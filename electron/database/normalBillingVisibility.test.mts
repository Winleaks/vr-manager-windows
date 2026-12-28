import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import * as transactions from './repositories/billingTransactions.ts';
import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { installInvoiceDriveIdentity } from './invoiceDriveIdentity.ts';
import { billingReadIndexes, initialSchema } from './schema.ts';
import * as revisions from './readRevision.ts';
import * as visibility from './normalBillingVisibility.ts';
import * as issuers from './billingIssuers.ts';
import * as credits from './creditNotes.ts';
import * as reports from './billingReports.ts';
import * as sharedTerms from '../../src/shared/invoicePaymentTerms.ts';
import * as terms from './invoicePaymentTerms.ts';
import * as validation from './businessValidation.ts';
import * as entities from './entitySync.ts';
import * as resolvedEntities from '../integrations/vrBakerEntities.ts';
import * as legacy from './legacyEntityRepair.ts';
import { installDocumentSyncQueue, documentSyncStatus } from './documentSyncQueue.ts';
import { installBillingPublication } from './billingPublication.ts';

function fixture(verbose?: (sql:string)=>void) {
  const db = new Database(':memory:',verbose?{verbose}:{});
  db.pragma('foreign_keys=ON');
  db.exec(initialSchema);
  issuers.ensureBillingIssuerSchema(db); credits.ensureCreditNoteSchema(db); entities.installEntitySyncState(db);
  installBillingPublication(db); installInvoiceDriveIdentity(db); db.exec(billingReadIndexes); installDocumentSyncQueue(db); visibility.installNormalBillingVisibility(db);
  db.exec(`INSERT INTO clients(id,name) VALUES(1,'Normal owner'),(2,'Hidden owner');
    INSERT INTO companies(id,client_id,name,supabase_company_id) VALUES(1,1,'Normal Company','normal'),(2,2,'Hidden Company','hidden');
    INSERT INTO stores(id,company_id,name) VALUES(1,1,'Normal Store'),(2,2,'Hidden Store');
    INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,paid_amount,status)
      VALUES(1,1,'TEST-1','2026-09-20',100,20,'partial'),(2,2,'TEST-2','2026-09-20',900,600,'partial');
    INSERT INTO invoice_identities(invoice_id,issuer_id,series,sequence_number,reference,issuer_snapshot_json)
      SELECT id,1,'TEST',id,invoice_number,'{}' FROM invoices;
    INSERT INTO invoice_items(id,invoice_id,product_name,quantity,unit_price,total_price) VALUES(1,1,'Bread',1,100,100),(2,2,'Bread',1,900,900);
    INSERT INTO payments(company_id,invoice_id,issuer_id,amount,payment_date,method)
      VALUES(1,1,1,20,'2026-09-20','cash'),(2,2,1,600,'2026-09-20','cash');
    INSERT INTO credit_notes(id,company_id,issuer_id,reference,series,sequence_number,issue_date,reason,issuer_snapshot_json,customer_snapshot_json,net_amount,total_amount)
      VALUES(1,1,1,'CN-1','CN',1,'2026-09-20','Fixture','{}','{}',10,10),(2,2,1,'CN-2','CN',2,'2026-09-20','Fixture','{}','{}',90,90);
    INSERT INTO credit_note_invoice_links(credit_note_id,invoice_id,credited_net,credited_total) VALUES(1,1,10,10),(2,2,90,90);`);
  const mocks: Record<string, unknown> = {
    '../db': { db }, '../readRevision.ts': revisions, '../normalBillingVisibility': visibility, '../billingReports.ts': reports,
    '../invoicePaymentTerms':terms, '../../../src/shared/invoicePaymentTerms.ts':sharedTerms,
    '../billingIssuers': issuers, '../creditNotes': credits, '../businessValidation': validation,
    '../../integrations/vrBakerEntities': resolvedEntities, '../entitySync': entities, '../legacyEntityRepair': legacy, './billingTransactions': transactions,
  };
  const compiled = ts.transpileModule(readFileSync(new URL('./repositories/billingRepo.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const repo: any = {};
  runInNewContext(compiled, { exports: repo, require: (name: string) => {
    if (!(name in mocks)) throw Error(`Unexpected dependency ${name}`);
    return mocks[name];
  } });
  return { db, repo };
}

test('normal read projection excludes hidden companies from nested reports, invoices, credit and direct IDs without changing history', () => {
  const { db, repo } = fixture();
  try {
    assert.throws(() => repo.getAllCompaniesAndStores(), /Vizibilitatea/);
    visibility.replaceNormalBillingVisibility(db, [2]);
    assert.deepEqual(Array.from(repo.getAllCompaniesAndStores(), (row: any) => row.id), [1]);
    assert.equal(repo.getAllCompaniesAndStoresForRouting().length, 2, 'protected assignment UI retains raw company selection');
    assert.equal(repo.getClients().length, 1);
    assert.equal(repo.getCompaniesByClientId(2).length, 0);
    assert.equal(repo.getStoresByCompanyId(2).length, 0);
    assert.equal(repo.getCompanyProfileDetails(2), null);
    assert.equal(repo.getCompanyProfileDetails(1).invoices.length, 1);
    assert.equal(repo.getInvoicesByDateRange().length, 1);
    assert.equal(repo.getInvoiceById(1).accountOutstanding.total, 70);
    assert.throws(() => repo.getInvoiceById(2), /nu există/);
    assert.throws(() => repo.getStatement(2, 1, '2026-09-01', '2026-09-30'), /nu există/);
    assert.equal(repo.getStatement(1, 1, '2026-09-01', '2026-09-30').closing, 70);
    assert.equal(repo.getPaymentReport('2026-09-01','2026-09-30').length, 1);
    assert.equal(repo.getBillingStats().totalInvoiced, 100);
    const weekly = repo.getBillingStats(1,'2026-09-14','2026-09-20');
    assert.equal(weekly.totalInvoiced, 100); assert.equal(weekly.totalPaid, 20); assert.equal(weekly.totalCredited, 10); assert.equal(weekly.totalUnpaid, 70);
    assert.equal(repo.listCreditNotes().length, 1);
    assert.equal(repo.readCreditNoteDraft().length, 1);
    assert.throws(() => repo.readCreditNote(2), /nu există/);
    assert.throws(() => repo.cancelInvoice(2,'Fixture'), /nu este disponibilă/);
    assert.throws(() => repo.recordCompanyPayment({companyId:2}), /nu este disponibilă/);
    assert.throws(() => repo.transferCredit({companyId:2}), /facturarea normală/);
    assert.throws(() => repo.applyCompanyCredit({companyId:2,invoiceId:2}), /nu este disponibilă/);
    assert.throws(() => repo.issueCreditNote({items:[{invoiceItemId:2}]}), /nu este disponibilă/);
    assert.equal((db.prepare('SELECT SUM(total_amount) AS total FROM invoices').get() as any).total,1000);
    visibility.replaceNormalBillingVisibility(db, []);
    assert.equal(repo.getInvoicesByDateRange().length, 2, 'unassign restores visibility, not a duplicate invoice');
  } finally { db.close(); }
});

test('visibility migration/replica and failed writes retain data and fail closed when verification is pending', () => {
  const { db, repo } = fixture();
  try {
    visibility.installNormalBillingVisibility(db);
    visibility.replaceNormalBillingVisibility(db,[2,2]);
    assert.throws(() => visibility.replaceNormalBillingVisibility(db,[1,9999]), /FOREIGN KEY/);
    assert.equal(repo.getInvoicesByDateRange().length,1, 'failed replacement rolls back');
    const copy = new Database(db.serialize());
    try {
      const reader = visibility.normalBillingReadDatabase(copy);
      assert.equal((reader.prepare('SELECT COUNT(*) AS n FROM companies').get() as any).n,1);
      assert.equal(documentSyncStatus(reader).items.some(item=>item.reference==='TEST-2'||item.reference==='CN-2'),false);
      assert.throws(()=>reader.prepare('DELETE FROM invoices'),/numai citiri/);
      visibility.invalidateNormalBillingVisibility(copy);
      assert.throws(()=>reader.prepare('SELECT * FROM invoices'),/Vizibilitatea/);
    } finally { copy.close(); }
    assert.equal(repo.getInvoicesByDateRange().length,1);
  } finally { db.close(); }
});


test('paged invoices preserve visibility, financials, filters and validate untrusted parameters', () => {
 const {db,repo}=fixture();
 try {
  visibility.replaceNormalBillingVisibility(db,[2]);
  db.exec("INSERT INTO company_credit_entries(id,company_id,issuer_id,source_type,original_amount,available_amount) VALUES(20,1,1,'legacy',15,0); INSERT INTO invoice_credit_applications(credit_entry_id,invoice_id,amount,reason) VALUES(20,1,15,'fixture'); UPDATE stores SET name='Școală' WHERE id=1;");
  assert.equal(repo.getInvoicePage({search:'șCOALĂ'}).total,1);
  const page=repo.getInvoicePage({});
  assert.equal(page.total,1); assert.equal(page.rows.length,1);
  const full=repo.getInvoiceById(1);
  for(const key of ['grossAmount','creditedAmount','netAmount','cashPaid','appliedCredit','outstanding','due_date']) assert.equal(page.rows[0][key],full[key],key);
  assert.deepEqual(credits.getInvoiceFinancialsBatch(db,[1,2]).get(1),credits.getInvoiceFinancials(db,1));
  assert.equal(repo.getAllCompaniesAndStores()[0].unpaidTotal,55);
  assert.equal(credits.getInvoiceFinancialsBatch(visibility.normalBillingReadDatabase(db),[1,2]).has(2),false);
  db.exec("UPDATE invoice_credit_applications SET reversed_at=CURRENT_TIMESTAMP WHERE credit_entry_id=20; UPDATE invoices SET status='cancelled' WHERE id=2;");
  assert.deepEqual(credits.getInvoiceFinancialsBatch(db,[1,2]).get(1),credits.getInvoiceFinancials(db,1));
  assert.deepEqual(credits.getInvoiceFinancialsBatch(db,[1,2]).get(2),credits.getInvoiceFinancials(db,2));
  assert.equal(page.rows[0].appliedCredit,15); assert.equal(page.rows[0].outstanding,55);
  assert.equal(page.rows[0].items,undefined); assert.equal(page.rows[0].issuer_snapshot_json,undefined);
  assert.equal(repo.getInvoicePage({search:'Hidden'}).total,0);
  assert.equal(repo.getInvoicePage({search:'normal company',status:'partial',issuerId:1}).total,1);
  assert.equal(repo.getInvoicePage({search:'TEST-2'}).total,0);
  assert.equal(repo.getInvoicePage({search:'%'}).total,0);
  assert.equal(repo.getInvoicePage({startDate:'2026-09-21',endDate:'2026-09-30'}).total,0);
  for(const input of [null,[],{page:0},{page:1.5},{page:Infinity},{search:42},{search:'x'.repeat(201)},{status:'bad'},{issuerId:-1},{startDate:'2026-02-30',endDate:'2026-03-01'}]) assert.throws(()=>repo.getInvoicePage(input));
 } finally {db.close();}
});

test('10000 invoices: bounded hydration, full-history search, deterministic pages and event-loop stall benchmark', async () => {
 const {db,repo}=fixture();
 try {
  visibility.replaceNormalBillingVisibility(db,[]);
  db.transaction(()=>{
   const add=db.prepare("INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,paid_amount,status) VALUES(?,1,?,'2026-09-19',100,0,'unpaid')");
   const item=db.prepare("INSERT INTO invoice_items(invoice_id,product_name,quantity,unit_price,total_price) VALUES(?,'Bread',1,100,100)");
   for(let id=3;id<=10000;id++){add.run(id,'HISTORY-'+id);item.run(id);}
  })();
  async function measure(fn:()=>any){
   const start=performance.now();let lag=0;
   const heartbeat=new Promise<void>(resolve=>setTimeout(()=>{lag=performance.now()-start;resolve();},0));
   const result=fn();const elapsed=performance.now()-start;await heartbeat;return {result,elapsed,lag};
  }
  const before=await measure(()=>repo.getInvoicesByDateRange());
  const after=await measure(()=>repo.getInvoicePage({}));
  assert.equal(before.result.length,10000); assert.equal(after.result.total,10000);assert.equal(after.result.rows.length,50);
  assert.equal(repo.getInvoicePage({search:'HISTORY-10000'}).rows.some((r:any)=>r.invoice_number==='HISTORY-10000'),true);
  const next=repo.getInvoicePage({page:2});assert.equal(next.rows.some((r:any)=>after.result.rows.some((p:any)=>p.id===r.id)),false);
  assert.equal(repo.getInvoicePage({page:999}).page,200);
  assert.equal(repo.getInvoicePage({status:'unpaid'}).total,9998);
  assert.ok(after.elapsed < before.elapsed,'bounded list must improve latency');
  const ids=before.result.map((r:any)=>r.id);
  const oldFinancials=await measure(()=>ids.map((id:number)=>credits.getInvoiceFinancials(db,id)));
  const batchFinancials=await measure(()=>credits.getInvoiceFinancialsBatch(db,ids));
  ids.forEach((id:number,index:number)=>assert.deepEqual(batchFinancials.result.get(id),oldFinancials.result[index]));
  const clients=repo.getAllCompaniesAndStores();
  assert.equal(clients.find((c:any)=>c.id===1).unpaidInvoicesCount,9999);
  assert.equal(clients.find((c:any)=>c.id===1).unpaidTotal,999870);
  console.log(JSON.stringify({financialBenchmark:{beforeMs:oldFinancials.elapsed,afterMs:batchFinancials.elapsed}}));
  console.log(JSON.stringify({invoiceBenchmark:{count:10000,beforeMs:before.elapsed,afterMs:after.elapsed,beforeEventLoopLagMs:before.lag,afterEventLoopLagMs:after.lag}}));
 } finally {db.close();}
});

test('Sales Day Book exports only visible documents of the issuing company with signed amounts and real Excel dates', async () => {
  const { db, repo } = fixture();
  try {
    db.exec(`ALTER TABLE invoices ADD COLUMN due_date DATE;
      UPDATE invoices SET invoice_date='2026-08-31', due_date='2026-09-01',
        total_amount=12, vat_net_amount=10, vat_amount=2, status='credited' WHERE id=1;
      UPDATE credit_notes SET issue_date='2026-09-01', total_amount=6, vat_amount=1, net_amount=5,
        customer_snapshot_json='{"companyName":"Issued customer"}' WHERE id=1;
      INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,status) VALUES
        (3,1,'00003','2026-09-01',50,'paid'),(4,1,'VOID','2026-09-01',100,'cancelled'),
        (5,1,'OTHER','2026-09-01',200,'unpaid');
      INSERT INTO invoice_identities(invoice_id,issuer_id,series,sequence_number,reference,issuer_snapshot_json)
        SELECT id,CASE id WHEN 5 THEN 2 ELSE 1 END,'TEST',id,invoice_number,'{}' FROM invoices WHERE id>=3;
      INSERT INTO credit_notes(company_id,issuer_id,reference,series,sequence_number,issue_date,reason,issuer_snapshot_json,customer_snapshot_json,net_amount,total_amount,status)
        VALUES(1,1,'VOID-CN','CN',3,'2026-09-01','Fixture','{}','{}',2,2,'cancelled');`);
    const read = (code = 'goodness', from = '2026-08-31', to = '2026-09-01') => repo.getSalesDayBook(code, from, to);
    assert.throws(() => read(), /Vizibilitatea/);
    visibility.replaceNormalBillingVisibility(db, [2]);
    assert.throws(() => read('all'), /emitent/);
    assert.throws(() => read('vatra','2026-02-30'), /calendaristică/);
    assert.throws(() => read('vatra','2026-09-02'), /inversată/);
    assert.equal(read('vatra').rows[0].reference, 'OTHER');
    assert.equal(read('vatra').rows.length, 1);
    assert.equal(read('vatra','2026-09-02','2026-09-02').rows.length, 0);
    assert.deepEqual(read('goodness','2026-09-01','2026-09-30').rows.map((r: any) => r.reference), ['00003','CN-1']);
    const report = read();
    assert.deepEqual(report.rows.map((r: any) => r.reference), ['00003','CN-1','TEST-1']);
    const { salesDayBookWorkbook } = await import('../../src/utils/salesDayBookWorkbook.ts');
    const { default: ExcelJS } = await import('exceljs');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await salesDayBookWorkbook(report));
    assert.equal(book.worksheets.length, 1);
    const sheet = book.getWorksheet('Sales Day Book')!;
    assert.equal(sheet.getCell('B1').value, report.issuerName);
    assert.deepEqual(sheet.getCell('B2').value, new Date('2026-09-01'));
    assert.equal(sheet.getCell('B4').value, 'Sales Day Book');
    assert.equal(sheet.autoFilter, 'A7:G10');
    assert.deepEqual(Array.from(sheet.getRow(7).values as any[]).slice(1), ['INVOICE#','CUSTOMER','DATE','due date','Gross TOTAL','VAT(£)','Net TOTAL']);
    assert.equal(sheet.getCell('A8').value, '00003');
    assert.equal(sheet.getCell('B9').value, 'Issued customer');
    assert.equal(sheet.getCell('D9').value, null);
    assert.deepEqual(sheet.getCell('C10').value, new Date('2026-08-31'));
    assert.deepEqual(sheet.getCell('D10').value, new Date('2026-09-01'));
    assert.equal(sheet.getCell('C10').numFmt, 'dd/mm/yyyy');
    assert.equal(sheet.getCell('E10').numFmt, '#,##0.00');
    for (const [index, amounts] of [[50,0,50],[-6,-1,-5],[12,2,10]].entries()) {
      const row = sheet.getRow(8 + index);
      const actual = [5,6,7].map(column => row.getCell(column).value as number);
      assert.deepEqual(actual, amounts);
      assert.equal(Math.round(actual[0]*100), Math.round(actual[1]*100) + Math.round(actual[2]*100));
    }
  } finally { db.close(); }
});

test('customer debt reconciles current balances for the selected issue period across both Excel sheets', async () => {
  const { db, repo } = fixture();
  try {
    db.exec(`ALTER TABLE invoices ADD COLUMN due_date DATE;
      UPDATE invoices SET invoice_date='2026-09-01', due_date='2026-09-08' WHERE id=1;
      UPDATE credit_notes SET issue_date='2026-12-01' WHERE id=1;
      INSERT INTO companies(id,client_id,name) VALUES(3,1,'Debitor B');
      INSERT INTO stores(id,company_id,name) VALUES(3,3,'Magazin B');
      INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,paid_amount,status) VALUES
        (3,1,'0003','2026-11-30',20.22,0,'unpaid'), (4,1,'AUG','2026-08-31',80,0,'unpaid'),
        (5,1,'VATRA','2026-10-01',25,0,'unpaid'), (6,1,'PAID','2026-10-12',50,50,'paid'),
        (7,1,'VOID','2026-09-02',90,0,'cancelled'), (8,3,'B','2026-11-26',125.01,0,'unpaid');
      UPDATE payments SET payment_date='2026-12-02' WHERE invoice_id=1;
      INSERT INTO payments(company_id,invoice_id,issuer_id,amount,payment_date,method)
        VALUES(1,6,1,50,'2026-12-01','cash');
      INSERT INTO invoice_identities(invoice_id,issuer_id,series,sequence_number,reference,issuer_snapshot_json)
        SELECT id,CASE id WHEN 5 THEN 2 ELSE 1 END,'TEST',id,invoice_number,'{}' FROM invoices WHERE id>=3;
      INSERT INTO company_credit_entries(id,company_id,issuer_id,source_type,original_amount,available_amount)
        VALUES(1,1,1,'legacy',5.11,0);
      INSERT INTO invoice_credit_applications(credit_entry_id,invoice_id,amount,reason,applied_at)
        VALUES(1,1,5.11,'Fixture','2026-12-02');`);
    const read = (code = 'goodness', from = '2026-09-01', to = '2026-11-30') => repo.getCustomerDebt(code, from, to);
    assert.throws(() => read(), /Vizibilitatea/);
    visibility.replaceNormalBillingVisibility(db, [2]);
    assert.throws(() => read('both'), /emitent/);
    assert.throws(() => read('vatra','2026-12-01'), /inversată/);
    assert.equal(read('vatra').invoices[0].reference, 'VATRA');
    assert.equal(read('vatra','2026-11-01').invoices.length, 0);
    const report = read();
    assert.deepEqual(report.invoices.map((doc: any) => doc.reference).sort(), ['0003','B','TEST-1']);
    const { customerDebtWorkbook } = await import('../../src/utils/customerDebtWorkbook.ts');
    const { default: ExcelJS } = await import('exceljs');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await customerDebtWorkbook(report));
    assert.deepEqual(book.worksheets.map(s => s.name), ['Sumar clienți', 'Facturi de achitat']);
    const [summary, details] = book.worksheets;
    for (const sheet of book.worksheets) {
      assert.equal(sheet.getCell('B1').value, report.issuerName);
      assert.deepEqual(sheet.getCell('B2').value, new Date('2026-09-01'));
      assert.deepEqual(sheet.getCell('B3').value, new Date('2026-11-30'));
      assert.deepEqual(sheet.getCell('B4').value, new Date(report.balanceDate));
    }
    const totals = new Map<string, number>();
    for (let n=7; n<=details.rowCount; n++) {
      const row = details.getRow(n);
      const name = row.getCell(1).text;
      totals.set(name, (totals.get(name) ?? 0) + Math.round(Number(row.getCell(7).value) * 100));
      if (row.getCell(3).value === 'TEST-1') {
        assert.equal(row.getCell(7).value, 64.89);
        assert.deepEqual(row.getCell(5).value, new Date('2026-09-08'));
      }
    }
    assert.deepEqual([summary.getCell('A7').value, summary.getCell('B7').value, summary.getCell('C7').value], ['Debitor B',1,125.01]);
    assert.deepEqual([summary.getCell('B8').value, summary.getCell('C8').value], [2,85.11]);
    for (const n of [7,8]) assert.equal(Math.round(Number(summary.getCell(n,3).value)*100), totals.get(summary.getCell(n,1).text));
    assert.deepEqual([summary.getCell('B9').value, summary.getCell('C9').value], [3,210.12]);
  } finally { db.close(); }
});

test('one invoice page uses bounded reads and preserves weekly reissue terms and credits',()=>{
 let reads=0;
 const {db,repo}=fixture(sql=>{if(/^(SELECT|WITH)/i.test(sql.trim())) reads++;});
 try {
  visibility.replaceNormalBillingVisibility(db,[2]);
  db.exec(`INSERT INTO invoice_import_batches(invoice_id,store_external_id,period_start,period_end,source_fingerprint)
    VALUES(1,'fixture','2026-09-14','2026-09-20','fixture');
    WITH RECURSIVE n(x) AS (VALUES(3) UNION ALL SELECT x+1 FROM n WHERE x<51)
    INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,paid_amount,status)
      SELECT x,1,'F-'||x,'2026-09-21',35,0,'unpaid' FROM n;
    INSERT INTO invoice_replacements(cancelled_invoice_id,replacement_invoice_id) VALUES(1,3),(3,4)`);
  const before=db.prepare('SELECT total_changes() n').get();
  reads=0;
  const page=repo.getInvoicePage({});
  const pageReads=reads;
  reads=0;
  const full=repo.getInvoicesByDateRange();
  console.log('SQL: invoices page / full',pageReads,reads);
  assert.equal(page.rows.length,50);
  assert.equal(full.length,50);
  assert.equal(page.rows.find((r:any)=>r.id===4).due_date,'2026-09-24');
  for(const row of page.rows){
   const detail=repo.getInvoiceById(row.id);
   const listed=full.find((r:any)=>r.id===row.id);
   for(const field of ['due_basis','due_date','period_start','period_end','outstanding','creditedAmount','netAmount','appliedCredit']){
    assert.equal(row[field],detail[field],field);
    assert.equal(listed[field],detail[field],field);
   }
   assert.deepEqual(listed.items,detail.items);
  }
  assert.deepEqual(db.prepare('SELECT total_changes() n').get(),before);
  assert.ok(pageReads<=15);
 } finally {db.close();}
});

test('client history keeps latest payment revisions, financials and visibility across repeated visits', () => {
  const {db,repo}=fixture();
  try {
    visibility.replaceNormalBillingVisibility(db,[2]);
    db.transaction(()=>{
      const add=db.prepare("INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,paid_amount,status) VALUES(?,1,?,'2026-09-19',100,100,'paid')");
      const line=db.prepare("INSERT INTO invoice_items(invoice_id,product_name,quantity,unit_price,total_price) VALUES(?,'Bread',1,10,10)");
      const pay=db.prepare("INSERT INTO payments(id,company_id,invoice_id,issuer_id,amount,payment_date,method) VALUES(?,1,?,1,100,'2026-09-19','cash')");
      for(let id=3;id<=502;id++){
        add.run(id,'PROFILE-'+id);pay.run(id,id);
        for(let count=0;count<10;count++)line.run(id);
      }
      const audit=db.prepare("INSERT INTO billing_audit_events(event_type,details) VALUES(?,?)");
      for(let i=0;i<10000;i++)audit.run(i%10?'invoice_created':'payment_updated',JSON.stringify({paymentId:1+i%500}));
    })();
    const expected=db.prepare("SELECT MAX(id) AS revision FROM billing_audit_events WHERE event_type='payment_updated' AND json_extract(details,'$.paymentId')=1").get() as {revision:number};
    for(let visit=1;visit<=2;visit++){
      const start=performance.now();
      const profile=repo.getCompanyProfileDetails(1);
      const profileMs=performance.now()-start;
      const reportStart=performance.now();
      const payments=repo.getPaymentReport('2026-09-01','2026-09-30');
      console.log({visit,profileMs,reportMs:performance.now()-reportStart,profileBytes:Buffer.byteLength(JSON.stringify(profile))});
      assert.equal(profile.invoices.length,501);
      assert.equal(profile.stats.totalUnpaid,70);
      assert.ok(profile.invoices.every((inv:any)=>inv.items===undefined && inv.issuer_snapshot_json===undefined));
      assert.equal(profile.invoices.find((inv:any)=>inv.id===1).outstanding,70);
      assert.equal(repo.getInvoiceById(1).items[0].productName,'Bread');
      for(const rows of [profile.payments,payments]){
        assert.equal(rows.length,501);
        assert.equal(rows.find((p:any)=>p.id===1).edit_revision,expected.revision);
        assert.equal(rows.find((p:any)=>p.id===3).edit_revision,0);
      }
    }
  } finally {db.close();}
});

test('profile and payment history agree after posting, editing, retry, stale delete and deletion', () => {
  const {db,repo}=fixture();
  try {
    visibility.replaceNormalBillingVisibility(db,[2]);
    db.exec(`INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,paid_amount,status)
      VALUES(3,1,'CHECK-3','2026-09-21',50,0,'unpaid');
      INSERT INTO invoice_identities(invoice_id,issuer_id,series,sequence_number,reference,issuer_snapshot_json)
      VALUES(3,1,'TEST',3,'CHECK-3','{}')`);
    const check = (paid:number) => {
      const profile=repo.getCompanyProfileDetails(1);
      const rows=repo.getPaymentReport('2026-09-01','2026-09-30');
      assert.equal(rows.length,paid ? 2 : 1);
      assert.equal(profile.payments.length,rows.length);
      for(const row of rows){
        assert.equal(row.company_id,1);
        const local=profile.payments.find((p:any)=>p.id===row.id);
        for(const key of ['amount','method','bank_name','invoice_id','issuer_id','payment_date','edit_revision'])
          assert.equal(local[key],row[key]);
      }
      assert.equal(profile.stats.totalUnpaid,120-paid);
      assert.equal(profile.stats.totalPaid,20+paid);
      assert.equal(profile.invoices.find((i:any)=>i.id===3).outstanding,50-paid);
      assert.equal(repo.getAllCompaniesAndStores()[0].unpaidTotal,120-paid);
      assert.equal(repo.getInvoiceById(3).paid_amount,paid);
      return rows.find((row:any)=>row.invoice_id===3);
    };
    check(0);
    repo.recordCompanyPayment({companyId:1,issuerId:1,invoiceId:3,amount:12.25,paymentDate:'2026-09-21',method:'cash'});
    const initial=check(12.25);
    assert.equal(initial.edit_revision,0);
    const edit={id:initial.id,amount:25.75,method:'card',operationId:randomUUID(),expectedRevision:initial.edit_revision,
      paymentDate:'2026-09-22',reason:'Test correction'};
    const saved=repo.updatePayment(edit);
    assert.deepEqual(repo.updatePayment(edit),saved);
    const current=check(25.75);
    assert.ok(current.edit_revision>0);
    assert.equal(current.method,'card');
    assert.equal(current.bank_name,null);
    assert.equal(repo.getPaymentReport('2026-09-21','2026-09-21').length,0);
    assert.throws(()=>repo.updatePayment({...edit,operationId:randomUUID()}),/între timp/);
    const remove={id:current.id,expectedAmount:current.amount,expectedRevision:current.edit_revision,
      operationId:randomUUID(),reason:'Test deletion'};
    assert.throws(()=>repo.deletePayment({...remove,expectedRevision:0}),/între timp/);
    check(25.75);
    const removed=repo.deletePayment(remove);
    assert.deepEqual(repo.deletePayment(remove),removed);
    check(0);
    assert.equal(repo.getCompanyProfileDetails(2),null);
    assert.equal((db.prepare('SELECT amount FROM payments WHERE company_id=2').get() as any).amount,600);
  } finally {db.close();}
});

test('small profile in a large invoice history stays scoped to the selected client', () => {
  const { db, repo } = fixture();
  try {
    visibility.replaceNormalBillingVisibility(db, []);
    db.exec(`WITH RECURSIVE ids(n) AS (SELECT 3 UNION ALL SELECT n+1 FROM ids WHERE n<50002)
      INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,paid_amount,status)
      SELECT n,2,'OTHER-'||n,'2026-09-19',100,100,'paid' FROM ids;
      INSERT INTO invoice_identities(invoice_id,issuer_id,series,sequence_number,reference,issuer_snapshot_json)
      SELECT id,1,'TEST',id,invoice_number,'{}' FROM invoices WHERE id>2;
      INSERT INTO payments(company_id,invoice_id,issuer_id,amount,payment_date,method)
      SELECT 2,id,1,100,'2026-09-19','cash' FROM invoices WHERE id>2;`);
    const listStart = performance.now();
    const clients = repo.getAllCompaniesAndStores();
    console.log({listMs:performance.now()-listStart});
    assert.equal(clients.find((row:any) => row.id===2).unpaidTotal,210);
    for (let visit=1; visit<=2; visit++) {
      const start=performance.now();
      const profile=repo.getCompanyProfileDetails(1);
      console.log({visit,profileMs:performance.now()-start});
      assert.equal(profile.invoices.length,1);
      assert.equal(profile.payments.length,1);
      assert.equal(profile.stats.totalUnpaid,70);
    }
  } finally { db.close(); }
});

test('profile reuses list amounts only until a write or a visibility change', () => {
  let sums=0;
  const {db,repo}=fixture(sql=>{if(sql.includes('SUM(link.credited_total)')) sums++;});
  try {
    visibility.replaceNormalBillingVisibility(db,[]);
    repo.getAllCompaniesAndStores();
    const before=sums;
    assert.ok(before>0);
    assert.equal(repo.getCompanyProfileDetails(1).stats.totalUnpaid,70);
    assert.equal(sums,before);
    db.exec("UPDATE credit_notes SET status='cancelled' WHERE id=1");
    assert.equal(repo.getCompanyProfileDetails(1).stats.totalUnpaid,80);
    assert.ok(sums>before);
    repo.getAllCompaniesAndStores();
    visibility.replaceNormalBillingVisibility(db,[1]);
    assert.equal(repo.getCompanyProfileDetails(1),null);
    visibility.invalidateNormalBillingVisibility(db);
    assert.throws(()=>repo.getCompanyProfileDetails(2),/Vizibilitatea/);
  } finally { db.close(); }
});

test('cached client list, profile and ledger agree after partial payment, settlement and advance', () => {
  const {db,repo}=fixture();
  try {
    visibility.replaceNormalBillingVisibility(db,[2]);
    const check=(due:number,credit:number)=>{
      const profile=repo.getCompanyProfileDetails(1);
      const listed=repo.getAllCompaniesAndStores()[0];
      assert.equal(profile.stats.totalUnpaid,due);
      assert.equal(profile.stats.totalPaid,90-due);
      assert.equal(profile.stats.totalCredited,10);
      assert.equal(profile.invoices[0].outstanding,due);
      assert.equal(listed.unpaidTotal,due);
      assert.equal(listed.unpaidInvoicesCount,due ? 1 : 0);
      assert.equal(listed.credit_balance,credit);
      assert.equal(profile.company.credit_balance,credit);
      assert.equal(profile.issuerCredits.find((c:any)=>c.issuer_id===1)?.balance ?? 0,credit);
      assert.equal(profile.creditLedger.entries.reduce((n:number,c:any)=>n+c.available_amount,0),credit);
      assert.equal(repo.getCompanyProfileDetails(1).stats.totalUnpaid,due);
      const receipts=repo.getPaymentReport('2026-09-01','2026-09-30');
      assert.equal(receipts.reduce((n:number,r:any)=>n+r.amount,0),90-due+credit);
    };
    const pay=(amount:number)=>repo.recordCompanyPayment({companyId:1,issuerId:1,amount,paymentDate:'2026-09-21',method:'cash'});
    check(70,0);
    pay(12.25);
    check(57.75,0);
    assert.throws(()=>db.transaction(()=>{pay(57.75);throw Error('rollback');})(),/rollback/);
    check(57.75,0);
    pay(57.75);
    check(0,0);
    pay(9.50);
    check(0,9.50);
    const advance=repo.getCompanyProfileDetails(1).payments.find((p:any)=>p.invoice_id===null);
    repo.deletePayment({id:advance.id,expectedRevision:advance.edit_revision,expectedAmount:9.50,reason:'Test removal',operationId:randomUUID()});
    check(0,0);
    assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
  } finally {db.close();}
});

test('one payment split across invoices and an advance invalidates every cached balance', () => {
  const {db,repo}=fixture();
  try {
    visibility.replaceNormalBillingVisibility(db,[2]);
    db.exec(`INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,paid_amount,status)
      VALUES(3,1,'SPLIT-3','2026-09-21',30.55,0,'unpaid');
      INSERT INTO invoice_identities(invoice_id,issuer_id,series,sequence_number,reference,issuer_snapshot_json)
      VALUES(3,1,'TEST',3,'SPLIT-3','{}')`);
    assert.equal(repo.getAllCompaniesAndStores()[0].unpaidTotal,100.55);
    repo.recordCompanyPayment({companyId:1,issuerId:1,invoiceId:3,amount:104.75,paymentDate:'2026-09-22',method:'cash'});
    const profile=repo.getCompanyProfileDetails(1);
    assert.deepEqual(Array.from(profile.invoices,(row:any)=>row.outstanding),[0,0]);
    assert.equal(profile.stats.totalUnpaid,0);
    assert.equal(profile.company.credit_balance,4.2);
    assert.equal(profile.payments.filter((p:any)=>p.payment_date==='2026-09-22').length,3);
    const [listed]=repo.getAllCompaniesAndStores();
    assert.equal(listed.unpaidTotal,0);
    assert.equal(listed.credit_balance,4.2);
    assert.equal(repo.getCompanyProfileDetails(2),null);
    assert.equal(db.pragma('integrity_check',{simple:true}),'ok');
  } finally {db.close();}
});

test('protected company directory keeps routing and store details without aggregating normal balances', () => {
  const reads: string[] = [];
  const {db,repo} = fixture(sql => reads.push(sql));
  try {
    visibility.replaceNormalBillingVisibility(db,[2]);
    const fields = (rows:any[]) => rows.map(({id,name,stores,issuer_name,supabase_company_id}) =>
      ({id,name,stores,issuer_name,supabase_company_id}));
    const expected = fields(repo.getAllCompaniesAndStoresForRouting());
    reads.length = 0;
    const directory = repo.getProtectedCompanyDirectory();
    assert.deepEqual(fields(directory), expected);
    assert.equal(directory.length, 2);
    assert.equal(reads.some(sql => /FROM (invoices|invoice_credit_applications|company_issuer_credits|credit_note_invoice_links)\b/i.test(sql)), false);
    assert.equal(repo.getAllCompaniesAndStores().length, 1);
    assert.equal(repo.getCompanyProfileDetails(2), null);
  } finally { db.close(); }
});

test('profile limits the root invoice set before aggregation and preserves handoff visibility', () => {
  const {db,repo} = fixture();
  try {
    visibility.replaceNormalBillingVisibility(db, [2]);
    db.exec(`INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,paid_amount,status)
      VALUES(3,2,'HANDOFF-3','2026-09-21',41.25,0,'unpaid'),(4,1,'HANDOFF-4','2026-09-21',5,0,'unpaid');
      INSERT INTO invoice_handoffs(operation_id,invoice_id,payload_hash,state)
      VALUES('received',3,'test','ready'),('pending',4,'test','prepared');`);
    const ids = (companyId?: number) => visibility.normalBillingReadDatabase(db,companyId)
      .prepare('SELECT id FROM visible_invoice_ids ORDER BY id').pluck().all();
    assert.deepEqual(ids(), [1,3]);
    assert.deepEqual(ids(1), [1]);
    assert.deepEqual(ids(2), [3]);
    assert.deepEqual(ids(999), []);
    for (const invalid of [0, -1, 1.1, NaN, Number.MAX_SAFE_INTEGER+1, '1 OR 1=1', null]) {
      assert.throws(() => repo.getCompanyProfileDetails(invalid));
      assert.throws(() => visibility.normalBillingReadDatabase(db, invalid as number));
    }
    const before = db.prepare('SELECT total_changes()').pluck().get();
    const listed = repo.getAllCompaniesAndStores();
    for (const [id, amount] of [[1,70],[2,41.25]]) {
      const profile = repo.getCompanyProfileDetails(id);
      assert.equal(profile.stats.totalUnpaid, amount);
      assert.equal(listed.find((row:any)=>row.id===id).unpaidTotal,amount);
      assert.deepEqual(Array.from(profile.invoices,(row:any)=>row.id),ids(id));
    }
    assert.equal(repo.getCompanyProfileDetails(2).payments.length,0);
    assert.equal(db.prepare('SELECT total_changes()').pluck().get(), before);
    visibility.invalidateNormalBillingVisibility(db);
    assert.throws(()=>repo.getCompanyProfileDetails(1),/Vizibilitatea/);
  } finally {db.close();}
});

test('profile IPC uses SQLite offline when visibility is verified and never skips an invalidated scope', async () => {
  const { db,repo }=fixture();
  try {
    let role='writer', driveChecks=0;
    const service=ts.createSourceFile('service.ts',readFileSync(new URL('../protectedRegistry/service.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true);
    const guard=service.statements.find(node=>ts.isFunctionDeclaration(node) && node.name?.text==='ensureNormalBillingVisibility')!;
    const options={compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}};
    const guards:any={};
    runInNewContext(ts.transpileModule(guard.getText(service), options).outputText, {
      exports:guards, db, ...visibility, getDeviceRole:()=>role,
      withRegistryRoutingLock:(work:()=>Promise<void>)=>work(),
      loadProtectedRoutingPolicy:async()=>{driveChecks++; throw Error('Drive offline');},
    });
    const handlers=new Map<string, (...args:any[])=>Promise<any>>();
    const imports:Record<string,unknown>={
      './trustedHandler':{handleTrustedIpc:(channel:string,handler:any)=>handlers.set(channel,handler)},
      '../database/repositories/billingRepo':repo,
      '../protectedRegistry/service':guards,
      '../database/db':{db},
      '../database/normalBillingVisibility':visibility,
    };
    const ipc:any={};
    const source=readFileSync(new URL('../ipc/billingHandlers.ts',import.meta.url),'utf8');
    runInNewContext(ts.transpileModule(source,options).outputText,{exports:ipc,require:(name:string)=>imports[name]??{}});
    ipc.registerBillingHandlers();
    const read=(id:number)=>handlers.get('billing:getCompanyProfile')!({},id);
    visibility.replaceNormalBillingVisibility(db,[2]);
    for (role of ['writer','viewer']) {
      assert.equal((await read(1)).stats.totalUnpaid,70);
      assert.equal(await read(2),null);
    }
    visibility.invalidateNormalBillingVisibility(db);
    await assert.rejects(read(1),/Vizibilitatea/);
    assert.equal(driveChecks,0);
    role='writer';
    await assert.rejects(read(1),/Drive offline/);
    assert.equal(driveChecks,1);
  } finally {db.close();}
});

test('single document reads narrow the owner before expanding invoice history and recheck visibility', t => {
  const queries: string[] = [];
  const {db, repo} = fixture(sql => queries.push(sql));
  t.after(() => db.close());
  visibility.replaceNormalBillingVisibility(db, []);
  const before = db.prepare('SELECT total_changes()').pluck().get();
  queries.length = 0;
  const full = repo.getInvoiceById(1);
  assert.equal(full.accountOutstanding.total, 70);
  assert.equal(full.items[0].productName, 'Bread');
  assert.equal(repo.readCreditNote(1).invoices[0].invoice_number, 'TEST-1');
  const scopes = queries.filter(sql => sql.includes('visible_invoice_ids AS'));
  assert.ok(scopes.length > 1);
  assert.ok(scopes.every(sql => sql.includes('WHERE s.company_id=1 AND NOT EXISTS')));
  assert.equal(db.prepare('SELECT total_changes()').pluck().get(), before);
  visibility.replaceNormalBillingVisibility(db, [1]);
  assert.throws(() => repo.getInvoiceById(1), /nu există/);
  assert.throws(() => repo.readCreditNote(1), /nu există/);
  db.exec("INSERT INTO invoice_handoffs(operation_id,invoice_id,payload_hash,state) VALUES('first',1,'test','prepared')");
  assert.throws(() => repo.getInvoiceById(1), /nu există/);
  db.exec("UPDATE invoice_handoffs SET state='ready'");
  assert.deepEqual(repo.getInvoiceById(1), full);
  assert.equal(repo.readCreditNote(1).reference, 'CN-1');
  visibility.invalidateNormalBillingVisibility(db);
  assert.throws(() => repo.getInvoiceById(1), /Vizibilitatea/);
  assert.throws(() => repo.readCreditNote(1), /Vizibilitatea/);
});

test('large financial selections retain visibility, credits, duplicate IDs and current balances in one pass', t => {
  const { db, repo } = fixture();
  t.after(() => db.close());
  visibility.replaceNormalBillingVisibility(db, [2]);
  db.exec(`WITH RECURSIVE ids(n) AS (VALUES(3) UNION ALL SELECT n+1 FROM ids WHERE n<1003)
    INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,paid_amount,status)
      SELECT n,1,'B-'||n,'2026-09-21',20,CASE WHEN n=1003 THEN 20 ELSE 0 END,
      CASE WHEN n=1003 THEN 'paid' ELSE 'unpaid' END FROM ids;
    INSERT INTO invoice_identities(invoice_id,issuer_id,series,sequence_number,reference,issuer_snapshot_json)
      SELECT id,1,'TEST',id,invoice_number,'{}' FROM invoices WHERE id>2;
    INSERT INTO invoice_handoffs(operation_id,invoice_id,payload_hash,state) VALUES('pending',501,'test','prepared');
    INSERT INTO invoice_items(invoice_id,product_name,quantity,unit_price,total_price)
      SELECT id,'Bread',1,20,20 FROM invoices WHERE id>=1000;`);
  const ids = [...Array.from({length:1003}, (_,i) => i+1), 1, 1003, 99999];
  const reader = visibility.normalBillingReadDatabase(db);
  const prepare = t.mock.method(db, 'prepare');
  const amounts = credits.getInvoiceFinancialsBatch(reader, ids);
  assert.equal(prepare.mock.callCount(), 6);
  assert.equal(amounts.size, 1001);
  assert.ok(!amounts.has(501) && !amounts.has(2));
  for (const id of [1,500,502,1003]) assert.deepEqual(amounts.get(id), credits.getInvoiceFinancials(db,id));
  const stats = () => repo.getBillingStats(1,'2026-09-01','2026-09-30');
  assert.equal(stats().totalUnpaid, 70 + 999*20);
  assert.equal(stats().totalInvoiced, 100 + 1000*20);
  const draft = repo.readCreditNoteDraft();
  assert.equal(draft.length,1001);
  assert.equal(draft.at(-1).items[0].remainingValue,20);
  db.exec('UPDATE invoices SET paid_amount=3.25 WHERE id=1002');
  assert.equal(stats().totalUnpaid,70 + 999*20 - 3.25);
  visibility.invalidateNormalBillingVisibility(db);
  assert.throws(() => credits.getInvoiceFinancialsBatch(reader, ids), /Vizibilitatea/);
});

test('mixed batches reject a hidden store or line before any write, even with repeated visible IDs', t => {
  const { db, repo } = fixture();
  t.after(() => db.close());
  visibility.replaceNormalBillingVisibility(db, [2]);
  const before = db.prepare('SELECT total_changes()').pluck().get();
  const orders = [{storeId:1},{storeId:1},{storeId:2}];
  assert.throws(() => repo.createWeeklyInvoices(orders,'2026-09-20'), /nu este disponibilă/);
  assert.throws(() => repo.createInvoiceBatchFromSync(orders,'2026-09-20'), /nu este disponibilă/);
  assert.throws(() => repo.issueCreditNote({items:[{invoiceItemId:1},{invoiceItemId:2}]}), /nu este disponibilă/);
  assert.throws(() => repo.issueCreditNote({items:[{invoiceItemId:'1'}]}), /număr întreg/);
  assert.equal(db.prepare('SELECT total_changes()').pluck().get(), before);
  const page = repo.getInvoicePage({search:'absent',page:500});
  assert.equal(page.page,1);
  assert.equal(page.total,0);
  assert.equal(page.rows.length,0);
});

test('payment report preserves visible advances, revisions and handoffs across visibility changes', () => {
  const { db, repo } = fixture();
  try {
    const read = () => repo.getPaymentReport('2026-09-20', '2026-09-20');
    assert.throws(read, /Vizibilitatea/);
    db.exec(`
      INSERT INTO invoices(id,store_id,invoice_number,invoice_date) VALUES
        (3,2,'READY','2026-09-01'),(4,1,'PREPARED','2026-09-02');
      INSERT INTO invoice_handoffs(operation_id,invoice_id,payload_hash,state)
        VALUES('received',3,'test','ready'),('pending',4,'test','prepared');
      INSERT INTO payments(id,company_id,invoice_id,issuer_id,amount,payment_date,method)
        VALUES(3,2,3,1,50,'2026-09-20','cash'),(4,1,4,1,20,'2026-09-20','cash'),
          (5,1,NULL,1,99,'2026-09-20','cash'),(6,1,1,1,10,'2026-09-21','cash');
      INSERT INTO billing_audit_events(event_type,details)
        VALUES('payment_updated','{"paymentId":3}'),('payment_updated','{"paymentId":"3"}');
    `);
    const compare = (ids: number[]) => {
      const before = db.prepare('SELECT total_changes()').pluck().get();
      const rows = read();
      assert.deepEqual(rows, reports.paymentReport(visibility.normalBillingReadDatabase(db), '2026-09-20','2026-09-20'));
      assert.deepEqual(rows.map((row: any) => row.id).sort(), ids);
      assert.equal(db.prepare('SELECT total_changes()').pluck().get(), before);
    };
    visibility.replaceNormalBillingVisibility(db,[2]);
    compare([1,3,5]);
    assert.equal(read().find((row: any) => row.id === 3).edit_revision,
      db.prepare("SELECT MAX(id) FROM billing_audit_events WHERE event_type='payment_updated'").pluck().get());
    db.exec("UPDATE invoice_handoffs SET state='ready' WHERE invoice_id=4");
    compare([1,3,4,5]);
    visibility.replaceNormalBillingVisibility(db,[]);
    compare([1,2,3,4,5]);
    visibility.invalidateNormalBillingVisibility(db);
    assert.throws(read, /Vizibilitatea/);
  } finally { db.close(); }
});

test('catalog refresh invalidates only changed invoice orders and repairs stale credit lines atomically', () => {
  const {db,repo} = fixture();
  try {
    db.exec(`
      UPDATE invoice_items SET external_product_id='p'||id, product_order=7;
      INSERT INTO credit_note_items(credit_note_id,source_invoice_id,source_invoice_item_id,store_name,product_name,
        quantity,unit_amount,net_amount,total_amount,product_order) VALUES(1,1,1,'Store','Bread',1,10,10,10,7);
      UPDATE invoices SET drive_file_id='file-'||id;
      UPDATE document_sync_queue SET state='ready',verified_at=10;
    `);
    const sync = (displayOrder: number | null) => repo.syncProductsFromVrBaker([
      {id:'p1',name:'Bread',displayOrder,priceStandard:10,available:true},
    ]);
    const rows = () => db.prepare(`SELECT i.id,i.drive_file_id,i.document_revision,i.paid_amount,i.total_amount,
      q.generation,q.state,q.verified_at,b.revision
      FROM invoices i JOIN document_sync_queue q ON q.kind='invoice' AND q.document_id=i.id
      JOIN billing_publication_queue b ON b.company_id=i.store_id ORDER BY i.id`).all() as any[];
    const order = () => db.prepare('SELECT product_order FROM credit_note_items').pluck().get();
    const original = rows();
    sync(7);
    sync(7);
    assert.deepEqual(rows(),original);
    db.exec('UPDATE credit_note_items SET product_order=NULL');
    sync(7);
    assert.equal(order(),7);
    assert.deepEqual(rows(),original);
    sync(null);
    const changed = rows();
    assert.equal(order(),null);
    assert.equal(changed[0].document_revision,original[0].document_revision+1);
    assert.equal(changed[0].generation,original[0].generation+1);
    assert.equal(changed[0].state,'pending');
    assert.equal(changed[0].drive_file_id,null);
    assert.equal(changed[0].paid_amount,original[0].paid_amount);
    assert.equal(changed[0].total_amount,original[0].total_amount);
    assert.deepEqual(changed[1],original[1]);
    sync(null);
    assert.deepEqual(rows(),changed);
    db.exec("CREATE TRIGGER abort_reorder BEFORE UPDATE ON credit_note_items BEGIN SELECT RAISE(ABORT,'rollback'); END");
    assert.throws(()=>sync(8),/rollback/);
    assert.deepEqual(rows(),changed);
    assert.equal(db.prepare("SELECT display_order FROM cloud_products WHERE supabase_product_id='p1'").pluck().get(),null);
    db.exec('DROP TRIGGER abort_reorder');
    sync(8);
    assert.equal(order(),8);
    assert.equal(rows()[0].generation,changed[0].generation+1);
  } finally { db.close(); }
});

test('targeted reads preserve document, payment and credit visibility for pending and ready transfers', () => {
  const {db} = fixture();
  try {
    const lookup = visibility.normalBillingReadDatabase(db,undefined,'lookup');
    const full = visibility.normalBillingReadDatabase(db);
    const compare = () => {
      for (const table of ['invoices','payments','invoice_items','invoice_drive_identity','credit_notes',
        'invoice_credit_applications','document_sync_queue','companies','stores','clients']) {
        const sql = 'SELECT * FROM '+table+' ORDER BY 1,2';
        assert.deepEqual(lookup.prepare(sql).all(),full.prepare(sql).all(),table);
      }
      assert.deepEqual(documentSyncStatus(lookup),documentSyncStatus(full));
    };
    assert.throws(()=>lookup.prepare('SELECT * FROM payments'),/Vizibilitatea/);
    visibility.replaceNormalBillingVisibility(db,[2]);
    db.exec(`INSERT INTO invoice_drive_identity(invoice_id,company_id,store_id) VALUES(1,1,1),(2,2,2);
      INSERT INTO credit_note_invoice_links(credit_note_id,invoice_id,credited_net,credited_total) VALUES(1,2,1,1);`);
    compare();
    assert.equal(lookup.prepare('SELECT COUNT(*) FROM credit_notes').pluck().get(),0);
    db.exec("INSERT INTO invoice_handoffs(operation_id,invoice_id,payload_hash,state) VALUES('a',1,'test','prepared'),('b',2,'test','ready')");
    compare();
    assert.deepEqual(lookup.prepare('SELECT invoice_id FROM invoice_items').pluck().all(),[2]);
    db.exec("UPDATE invoice_handoffs SET state='ready'");
    compare();
    visibility.invalidateNormalBillingVisibility(db);
    assert.throws(()=>documentSyncStatus(lookup),/Vizibilitatea/);
  } finally { db.close(); }
});

test('billing keeps non-orderable variants distinct and retires only missing products', () => {
  const { db, repo } = fixture();
  try {
    const visible = { id: 'a', name: 'Bread', variantLabel: '500g', available: true, priceStandard: 3, displayOrder: 1 };
    const hidden = { ...visible, id: 'b', variantLabel: '700g', available: false };
    repo.syncProductsFromVrBaker([visible, hidden]);
    const states = () => db.prepare('SELECT supabase_product_id, available FROM cloud_products ORDER BY id').raw().all();
    assert.deepEqual(states(), [['a', 1], ['b', 1]]);
    repo.syncProductsFromVrBaker([hidden], true);
    assert.deepEqual(states(), [['a', 1], ['b', 1]]);
    repo.syncProductsFromVrBaker([hidden]);
    assert.deepEqual(states(), [['a', 0], ['b', 1]]);
    repo.syncProductsFromVrBaker([{ ...visible, available: false }, hidden]);
    assert.deepEqual(states(), [['a', 1], ['b', 1]]);
  } finally { db.close(); }
});
