import { getDailyCashReportSnapshot } from './dailyCashReport.ts';
import {processDriverCashBatch} from '../integrations/driverCashProcessor.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { initialSchema } from './schema.ts';
import { ensureBillingIssuerSchema } from './billingIssuers.ts';
import { ensureCreditNoteSchema } from './creditNotes.ts';
import { installBillingPublication } from './billingPublication.ts';
import { installDriverCash,upgradeDriverCashRouting,applyDriverCash,type DriverCashCommand } from './driverCash.ts';
import { updatePaymentTransaction } from './repositories/billingTransactions.ts';
import {recoverDriverCashRouting,recoverDriverCashAssociation,legacyDriverCashRoutingError} from '../integrations/driverCashRecovery.ts';
import {recordDriverCashConflict,driverCashRequestMatches} from './driverCash.ts';
function fixture(migrate=true) {
 const db=new Database(':memory:');db.exec(initialSchema);ensureBillingIssuerSchema(db);ensureCreditNoteSchema(db);installBillingPublication(db);installDriverCash(db);
 if(migrate) upgradeDriverCashRouting(db);
 const issuer=(db.prepare('SELECT id FROM billing_issuers ORDER BY id LIMIT 1').get() as any).id;
 db.prepare('INSERT INTO clients(id,name) VALUES(1,?)').run('Client');
 const company=randomUUID(),store=randomUUID(),driver=randomUUID();
 db.prepare('INSERT INTO companies(id,client_id,name,supabase_company_id,issuer_id) VALUES(1,1,?,?,?)').run('Company',company,issuer);
 db.prepare('INSERT INTO stores(id,company_id,name,supabase_store_id) VALUES(1,1,?,?)').run('Store',store);
 for (let n=1;n<=2;n++) {
  db.prepare("INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,paid_amount,status) VALUES(?,1,?, ?,50,0,'unpaid')").run(n,'INV'+n,'2026-10-0'+n);
  db.prepare("INSERT INTO invoice_identities(invoice_id,issuer_id,sequence_number,series,reference,issuer_snapshot_json) VALUES(?,?,?,'TEST',?,'{}')").run(n,issuer,n,'INV'+n);
 }
 const root=randomUUID();const command:DriverCashCommand={operation_id:root,root_operation_id:root,previous_operation_id:null,revision:1,recorded_at_ms:Date.parse('2026-10-07T03:00:00Z'),amount_pence:12500,driver_id:driver,driver_name:'Driver',store_id:store,store_name:'Store',company_id:company};
 return {db,command};
}
test('oldest invoices, surplus credit, exact replay and grouped reduction are atomic',()=>{
 const {db,command}=fixture();const r=applyDriverCash(db,command,'2026-10-07');assert.deepEqual(applyDriverCash(db,command,'2026-10-07'),r);
 assert.deepEqual(db.prepare('SELECT paid_amount FROM invoices ORDER BY id').all(),[{paid_amount:50},{paid_amount:50}]);
 assert.equal((db.prepare('SELECT SUM(balance) AS value FROM company_issuer_credits').get() as any).value,25);
 assert.equal((db.prepare('SELECT COUNT(*) AS value FROM cash_transactions').get() as any).value,1);
 assert.throws(()=>applyDriverCash(db,{...command,amount_pence:1}),/alte date/);
 const correction={...command,operation_id:randomUUID(),previous_operation_id:command.operation_id,revision:2,amount_pence:3000};applyDriverCash(db,correction,'2026-10-08');
 assert.deepEqual(db.prepare('SELECT paid_amount FROM invoices ORDER BY id').all(),[{paid_amount:30},{paid_amount:0}]);
 assert.equal((db.prepare('SELECT SUM(balance) AS value FROM company_issuer_credits').get() as any).value,0);
 assert.equal((db.prepare("SELECT SUM(CASE WHEN type='IN' THEN amount ELSE -amount END) AS value FROM cash_transactions").get() as any).value,30);
 const zero={...correction,operation_id:randomUUID(),previous_operation_id:correction.operation_id,revision:3,amount_pence:0};applyDriverCash(db,zero,'2026-10-08');
 assert.equal((db.prepare('SELECT SUM(paid_amount) AS value FROM invoices').get() as any).value,0);
 db.close();
});
test('No, then cash with no invoices becomes credit and direct allocation edits are denied',()=>{
 const {db,command}=fixture();db.exec('DELETE FROM invoice_identities;DELETE FROM invoices;');applyDriverCash(db,{...command,amount_pence:0},'2026-10-07');
 const next={...command,operation_id:randomUUID(),previous_operation_id:command.operation_id,revision:2,amount_pence:1001};applyDriverCash(db,next,'2026-10-07');
 const payment=db.prepare('SELECT * FROM payments').get() as any;assert.equal(payment.amount,10.01);assert.equal(payment.invoice_id,null);
 assert.throws(()=>updatePaymentTransaction(db,{id:payment.id,amount:3,method:'cash',reason:'test',operationId:randomUUID(),expectedRevision:0}),/suma întreagă/);
 db.close();
});
test('consumed credit and injected write failure preserve money, cash and queue',()=>{
 const {db,command}=fixture();applyDriverCash(db,command,'2026-10-07');db.exec('UPDATE company_credit_entries SET available_amount=0;');
 const next={...command,operation_id:randomUUID(),previous_operation_id:command.operation_id,revision:2,amount_pence:0};
 assert.throws(()=>applyDriverCash(db,next,'2026-10-07'),/utilizat/);
 assert.equal((db.prepare('SELECT amount_pence FROM driver_cash_receipts').get() as any).amount_pence,12500);
 assert.equal((db.prepare('SELECT SUM(paid_amount) AS value FROM invoices').get() as any).value,100);
 db.exec('UPDATE company_credit_entries SET available_amount=original_amount;CREATE TRIGGER reject_cash BEFORE INSERT ON cash_transactions BEGIN SELECT RAISE(ABORT,\'injected\');END;');
 assert.throws(()=>applyDriverCash(db,{...next,amount_pence:3000},'2026-10-07'),/injected/);
 assert.equal((db.prepare('SELECT SUM(paid_amount) AS value FROM invoices').get() as any).value,100);
 assert.equal((db.prepare('SELECT COUNT(*) AS value FROM driver_cash_operations').get() as any).value,1);db.close();
});
test('closed current day reopens with audit; unknown mapping rolls back completely',()=>{
 const {db,command}=fixture();db.exec("INSERT INTO cash_days(date,opening_balance,is_closed,closing_balance) VALUES('2026-10-07',0,1,0);");
 applyDriverCash(db,command,'2026-10-07');assert.equal((db.prepare('SELECT is_closed FROM cash_days').get() as any).is_closed,0);
 assert.equal((db.prepare("SELECT count(*) AS value FROM cash_day_events WHERE event_type='reopen'").get() as any).value,1);
 assert.throws(()=>applyDriverCash(db,{...command,operation_id:randomUUID(),root_operation_id:randomUUID(),store_id:randomUUID()}),/inițială/);db.close();
});

test('lost acknowledgment retries once without duplicating money and restored older ledger stops',async()=>{
 const {db,command}=fixture();let cursor=0;let sent=0;
 const input={...command,sequence_id:1,state:'PENDING'};
 const deps={current:()=>true,verifyCompany:()=>{},saveCursor:(n:number)=>{cursor=n;},ack:async()=>{sent++;if(sent===1)throw new Error('lost response');}};
 await assert.rejects(processDriverCashBatch(db,[input],'writer',deps),/lost response/);
 assert.equal(cursor,0);assert.equal((db.prepare('SELECT COUNT(*) AS count FROM cash_transactions').get() as any).count,1);
 await processDriverCashBatch(db,[{...input,driver_name:'Updated driver label'}],'writer',deps);
 assert.equal(cursor,1);assert.equal((db.prepare('SELECT COUNT(*) AS count FROM cash_transactions').get() as any).count,1);
 const other=fixture();await assert.rejects(processDriverCashBatch(other.db,[{...input,state:'PROCESSED'}],'writer',deps),/restaurarea/);
 assert.equal((other.db.prepare('SELECT COUNT(*) AS count FROM payments').get() as any).count,0);
 db.close();other.db.close();
});
test('two stores share oldest-invoice allocation without crossing company or issuer',()=>{
 const {db,command}=fixture();const issuer=(db.prepare('SELECT issuer_id FROM companies WHERE id=1').get() as any).issuer_id;
 db.exec("INSERT INTO stores(id,company_id,name) VALUES(2,1,'Other store');UPDATE invoices SET store_id=2 WHERE id=1;");
 const foreign=(db.prepare('SELECT id FROM billing_issuers WHERE id!=? LIMIT 1').get(issuer) as any).id;
 db.prepare("INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,paid_amount,status) VALUES(3,1,'OTHER','2020-01-01',100,0,'unpaid')").run();
 db.prepare("INSERT INTO invoice_identities(invoice_id,issuer_id,series,sequence_number,reference,issuer_snapshot_json) VALUES(3,?,'OTHER',1,'OTHER','{}')").run(foreign);
 applyDriverCash(db,{...command,amount_pence:6000},'2026-10-07');
 assert.deepEqual(db.prepare('SELECT paid_amount FROM invoices ORDER BY id').all(),[{paid_amount:50},{paid_amount:10},{paid_amount:0}]);db.close();
});

test('missing explicit company is retained as a conflict without assigning cash by label',async()=>{
 const {db,command}=fixture();let acknowledged:any;
 await processDriverCashBatch(db,[{...command,company_id:null,sequence_id:1,state:'PENDING'}],'writer',{
  current:()=>true,verifyCompany:()=>{},saveCursor:()=>{},ack:async(payload)=>{acknowledged=payload;},
 });
 assert.equal(acknowledged.state,'CONFLICT');assert.match(acknowledged.result.error,/Compania magazinului lipsește/);
 assert.equal((db.prepare('SELECT COUNT(*) AS value FROM payments').get() as any).value,0);
 assert.equal((db.prepare('SELECT COUNT(*) AS value FROM cash_transactions').get() as any).value,0);db.close();
});

test('zero without company is processed, later explicit association and positive correction are safe',()=>{
 const {db,command}=fixture();
 const zero={...command,company_id:null,amount_pence:0};applyDriverCash(db,zero,'2026-10-07');
 assert.equal((db.prepare('SELECT company_id FROM driver_cash_receipts').get() as any).company_id,null);
 assert.equal((db.prepare('SELECT count(*) AS n FROM cash_transactions').get() as any).n,0);
 assert.equal((db.prepare('SELECT count(*) AS n FROM payments').get() as any).n,0);
 const stored=(db.prepare('SELECT request FROM driver_cash_operations').get() as any).request;
 assert.equal(driverCashRequestMatches(stored,{...zero,company_id:command.company_id}),true);
 assert.equal(driverCashRequestMatches(stored,{...zero,company_id:command.company_id,amount_pence:1}),false);
 const correction={...command,operation_id:randomUUID(),previous_operation_id:command.operation_id,revision:2,amount_pence:1200};
 applyDriverCash(db,correction,'2026-10-08');
 assert.equal((db.prepare('SELECT amount_pence FROM driver_cash_receipts').get() as any).amount_pence,1200);
 assert.equal((db.prepare('SELECT sum(amount) AS n FROM cash_transactions').get() as any).n,12);db.close();
});

test('retry intent survives lost response and preserves audit and unrelated financial conflicts',async()=>{
 const {db,command}=fixture();recordDriverCashConflict(db,command,legacyDriverCashRoutingError);
 const other={...command,operation_id:randomUUID(),root_operation_id:randomUUID()};other.root_operation_id=other.operation_id;
 recordDriverCashConflict(db,other,'Credit utilizat');let calls=0;
 await assert.rejects(recoverDriverCashRouting(db,async()=>{calls++;throw Error('lost response');},()=>true),/lost response/);
 assert.equal((db.prepare('SELECT state FROM driver_cash_operations WHERE operation_id=?').get(command.operation_id) as any).state,'RETRY_PENDING');
 await recoverDriverCashRouting(db,async()=>{calls++;},()=>true);
 assert.equal(calls,2);assert.equal((db.prepare('SELECT count(*) AS n FROM billing_audit_events').get() as any).n,1);
 applyDriverCash(db,command,'2026-10-08');applyDriverCash(db,command,'2026-10-08');
 assert.equal((db.prepare('SELECT count(*) AS n FROM cash_transactions').get() as any).n,1);
 assert.equal((db.prepare('SELECT state FROM driver_cash_operations WHERE operation_id=?').get(other.operation_id) as any).state,'CONFLICT');db.close();
});

test('migration retains v26 money and is transactional on failure',()=>{
 const {db,command}=fixture(false);applyDriverCash(db,command,'2026-10-07');
 const before=db.prepare('SELECT * FROM driver_cash_receipts').all();
 // Simulate the same nine-column legacy table and exercise preservation/rollback.
 assert.throws(()=>db.transaction(()=>{upgradeDriverCashRouting(db);throw Error('interrupted migration');})(),/interrupted/);
 assert.deepEqual(db.prepare('SELECT * FROM driver_cash_receipts').all(),before);
 assert.equal((db.pragma('table_info(driver_cash_receipts)') as any[]).find(row=>row.name==='company_id').notnull,1);
 db.transaction(()=>upgradeDriverCashRouting(db))();
 assert.deepEqual(db.prepare('SELECT * FROM driver_cash_receipts').all(),before);
 assert.equal((db.pragma('table_info(driver_cash_receipts)') as any[]).find(row=>row.name==='company_id').notnull,0);
 assert.equal((db.prepare('SELECT sum(amount) AS n FROM payments').get() as any).n,125);db.close();
});

function firstCashAfterNo(command:DriverCashCommand) {
 return {...command,operation_id:randomUUID(),previous_operation_id:command.operation_id,revision:2,
  collected_at_ms:command.recorded_at_ms,recorded_at_ms:command.recorded_at_ms+1000,sequence_id:2,state:'PENDING',
  zero_prefix:[{operation_id:command.operation_id,previous_operation_id:null,revision:1,recorded_at_ms:command.recorded_at_ms,amount_pence:0}]};
}
test('v2 zero continuity sends one acknowledgment, survives an interruption and cancels once',async()=>{
 const {db,command}=fixture();const positive=firstCashAfterNo(command);let acks=0;
 const deps={current:()=>true,saveCursor:()=>{},ack:async()=>{acks++;if(acks===1)throw Error('lost ack');}};
 await assert.rejects(processDriverCashBatch(db,[positive],'writer',deps),/lost ack/);
 assert.equal((db.prepare('SELECT count(*) AS n FROM payments').get() as any).n,3);
 assert.equal((db.prepare('SELECT count(*) AS n FROM cash_transactions').get() as any).n,1);
 await processDriverCashBatch(db,[positive],'writer',deps);assert.equal(acks,2);
 const cancel={...positive,zero_prefix:null,amount_pence:0,operation_id:randomUUID(),previous_operation_id:positive.operation_id,revision:3,sequence_id:3};
 await processDriverCashBatch(db,[cancel,cancel],'writer',deps);
 assert.equal((db.prepare("SELECT sum(CASE WHEN type='IN' THEN amount ELSE -amount END) AS n FROM cash_transactions").get() as any).n,0);
 assert.equal((db.prepare('SELECT count(*) AS n FROM cash_transactions').get() as any).n,2);db.close();
});
test('v2 continuity commits metadata before finance and rejects malformed or positive predecessors',async()=>{
 const {db,command}=fixture();const positive=firstCashAfterNo(command);let calls=0;
 const deps={current:()=>true,saveCursor:()=>{},ack:async()=>{},apply:async(c:DriverCashCommand)=>{calls++;if(calls===1)throw Object.assign(Error('offline'),{retryable:true});return applyDriverCash(db,c);}};
 await assert.rejects(processDriverCashBatch(db,[positive],'writer',deps),/offline/);
 assert.equal((db.prepare('SELECT count(*) AS n FROM cash_transactions').get() as any).n,0);
 assert.equal((db.prepare('SELECT revision FROM driver_cash_receipts').get() as any).revision,1);
 await processDriverCashBatch(db,[positive],'writer',deps);
 assert.equal((db.prepare('SELECT count(*) AS n FROM cash_transactions').get() as any).n,1);db.close();
 for(const bad of [{amount_pence:1},{revision:2},{operation_id:randomUUID()},{recorded_at_ms:command.recorded_at_ms+2000}]) {
  const f=fixture();const c=firstCashAfterNo(f.command);Object.assign(c.zero_prefix[0],bad);
  await assert.rejects(processDriverCashBatch(f.db,[c],'writer',{current:()=>true,saveCursor:()=>{},ack:async()=>{}}));
  assert.equal((f.db.prepare('SELECT count(*) AS n FROM cash_transactions').get() as any).n,0);f.db.close();
 }
});
test('missing association recovery is audited, requires the verified IDs and refuses prior money',async()=>{
 const {db,command}=fixture();const error='Asocierea magazinului, companiei sau emitentului necesită verificare.';
 recordDriverCashConflict(db,{...command,company_id:null},error);
 const c={...command,state:'CONFLICT',recoverable_association:true,hub_result:{error}};let retries=0;
 assert.equal(await recoverDriverCashAssociation(db,{...c,company_id:randomUUID()},async()=>{retries++;},()=>true),false);
 assert.equal(await recoverDriverCashAssociation(db,c,async()=>{retries++;},()=>true),true);
 assert.equal(retries,1);applyDriverCash(db,command);applyDriverCash(db,command);
 assert.equal((db.prepare('SELECT count(*) AS n FROM cash_transactions').get() as any).n,1);
 assert.equal(await recoverDriverCashAssociation(db,c,async()=>{retries++;},()=>true),false);
 assert.equal(retries,1);db.close();
});
test('a conflicting root does not prevent another store receipt, but its dependent revision waits',async()=>{
 const {db,command}=fixture();const failed={...command,company_id:null,sequence_id:1,state:'PENDING'};
 const otherId=randomUUID();const other={...command,operation_id:otherId,root_operation_id:otherId,sequence_id:3,state:'PENDING'};
 const dependent={...failed,operation_id:randomUUID(),previous_operation_id:command.operation_id,revision:2,sequence_id:2};const acks:any[]=[];
 await processDriverCashBatch(db,[failed,dependent,other],'writer',{current:()=>true,saveCursor:()=>{},ack:async p=>{acks.push(p);}});
 assert.deepEqual(acks.map(p=>p.operation_id),[command.operation_id,otherId]);
 assert.deepEqual(acks.map(p=>p.state),['CONFLICT','PROCESSED']);
 assert.equal((db.prepare('SELECT count(*) AS n FROM cash_transactions').get() as any).n,1);db.close();
});

test('restored conflict resumes a server-accepted retry and unprocessed zero metadata stays nonfinancial',async()=>{
 const {db,command}=fixture();const error='Asocierea magazinului, companiei sau emitentului necesită verificare.';
 recordDriverCashConflict(db,{...command,company_id:null},error);let retries=0;
 assert.equal(await recoverDriverCashAssociation(db,{...command,state:'PENDING',recoverable_association:true},async()=>{retries++;},()=>true),true);
 applyDriverCash(db,command);assert.equal(retries,1);
 assert.equal((db.prepare('SELECT count(*) AS n FROM cash_transactions').get() as any).n,1);db.close();
 const f=fixture();recordDriverCashConflict(f.db,{...f.command,company_id:null,amount_pence:0},legacyDriverCashRoutingError);
 await processDriverCashBatch(f.db,[firstCashAfterNo(f.command)],'writer',{current:()=>true,saveCursor:()=>{},ack:async()=>{}});
 assert.equal((f.db.prepare('SELECT count(*) AS n FROM cash_transactions').get() as any).n,1);
 assert.equal((f.db.prepare('SELECT count(*) AS n FROM payments').get() as any).n,3);f.db.close();
});

test('Writer restart processes queued receipts by collection day even out of order', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 13, 12) });
  const { db, command } = fixture();
  t.after(() => db.close());
  db.exec("INSERT INTO cash_days (date, opening_balance) VALUES ('2026-12-10', 100)");
  const incoming = [12, 13, 11, 12].map((day, index) => {
    const root = randomUUID();
    return {
      ...command, operation_id: root, root_operation_id: root, sequence_id: index + 1,
      state: 'PENDING', amount_pence: (index + 1) * 100,
      recorded_at_ms: Date.parse(`2026-12-${day}T09:00:00Z`),
    };
  });
  const acknowledgments: unknown[] = [];
  const deps = {
    current: () => true, verifyCompany: () => {}, saveCursor: () => {},
    ack: async (payload: Record<string, unknown>) => { acknowledgments.push(payload.state); },
  };
  await processDriverCashBatch(db, incoming, 'writer', deps);
  assert.deepEqual(acknowledgments, Array(4).fill('PROCESSED'));
  await processDriverCashBatch(db, incoming, 'writer', deps);
  const reports = [10, 11, 12, 13].map(day => {
    const report = getDailyCashReportSnapshot(db, `2026-12-${day}`)!;
    return [report.openingBalance, report.totalIn, report.balance, report.isClosed];
  });
  assert.deepEqual(reports, [
    [100, 0, 100, true],
    [100, 3, 103, true],
    [103, 5, 108, true],
    [108, 2, 110, false],
  ]);
});

test('Dec 12 receipt synchronized Dec 13 updates both reports and preserves closed days', () => {
  const { db, command } = fixture();
  try {
    db.exec(`
      INSERT INTO cash_days (date, opening_balance, closing_balance, is_closed, closed_at)
      VALUES ('2026-12-12',100,120,1,'2026-12-12 22:00:00'), ('2026-12-13',120,120,1,'2026-12-13 22:00:00');
      INSERT INTO cash_transactions (cash_day_id, type, category, amount)
      SELECT id, 'IN', 'other_collection', 20 FROM cash_days WHERE date='2026-12-12';
    `);
    const receipt = {
      ...command,
      amount_pence: 2555,
      collected_at_ms: Date.parse('2026-12-12T20:20:00Z'),
      recorded_at_ms: Date.parse('2026-12-13T06:30:00Z'),
    };
    const applied = applyDriverCash(db, receipt, '2026-12-13');
    assert.deepEqual(applyDriverCash(db, receipt, '2026-12-13'), applied);
    assert.deepEqual(db.prepare('SELECT date, opening_balance, closing_balance, is_closed, closed_at FROM cash_days ORDER BY date').all(), [
      { date: '2026-12-12', opening_balance: 100, closing_balance: 145.55, is_closed: 1, closed_at: '2026-12-12 22:00:00' },
      { date: '2026-12-13', opening_balance: 145.55, closing_balance: 145.55, is_closed: 1, closed_at: '2026-12-13 22:00:00' },
    ]);
    assert.equal(getDailyCashReportSnapshot(db, '2026-12-12')?.totalIn, 45.55);
    assert.equal(getDailyCashReportSnapshot(db, '2026-12-13')?.totalIn, 0);
    assert.deepEqual(db.prepare('SELECT payment_date, amount FROM payments').all(), [{ payment_date: '2026-12-12', amount: 25.55 }]);
    assert.deepEqual(db.prepare(`
      SELECT date FROM driver_cash_report_invalidations JOIN cash_days ON cash_day_id=id ORDER BY date
    `).all(), [{ date: '2026-12-12' }, { date: '2026-12-13' }]);

    applyDriverCash(db, {
      ...receipt, operation_id: randomUUID(), previous_operation_id: receipt.operation_id, revision: 2, amount_pence: 1555,
    }, '2026-12-13');
    assert.equal(getDailyCashReportSnapshot(db, '2026-12-12')?.totalIn, 45.55);
    const today = getDailyCashReportSnapshot(db, '2026-12-13');
    assert.equal(today?.totalOut, 10);
    assert.equal(today?.balance, 135.55);
    assert.equal(today?.isClosed, false);
  } finally {
    db.close();
  }
});

test('late cash creates a missing historical day using the London calendar during British Summer Time', () => {
  const { db, command } = fixture();
  try {
    db.exec("INSERT INTO cash_days (date, opening_balance) VALUES ('2026-07-22', 20)");
    applyDriverCash(db, {
      ...command,
      amount_pence: 1250,
      collected_at_ms: Date.parse('2026-07-20T23:30:00Z'),
      recorded_at_ms: Date.parse('2026-07-22T08:00:00Z'),
    }, '2026-07-22');
    assert.deepEqual(db.prepare('SELECT date, opening_balance, closing_balance, is_closed FROM cash_days ORDER BY date').all(), [
      { date: '2026-07-21', opening_balance: 20, closing_balance: 32.5, is_closed: 1 },
      { date: '2026-07-22', opening_balance: 32.5, closing_balance: null, is_closed: 0 },
    ]);
    assert.equal(getDailyCashReportSnapshot(db, '2026-07-21')?.totalIn, 12.5);
    assert.equal(getDailyCashReportSnapshot(db, '2026-07-22')?.transactionCount, 0);
  } finally {
    db.close();
  }
});

test('first money after zero belongs to collection day on restart and after legacy repair', async t => {
  const { repairDecemberDriverCash } = await import('./driverCashDateRepair.ts');
  const { db, command } = fixture();
  t.after(() => db.close());
  const collected = Date.parse('2026-12-12T04:40:20Z');
  const today = '2026-12-13';
  for (const amount of [4000, 6500]) {
    const root = randomUUID();
    const zero = { ...command, operation_id: root, root_operation_id: root, company_id: null,
      amount_pence: 0, recorded_at_ms: collected, collected_at_ms: collected };
    applyDriverCash(db, zero, today);
    applyDriverCash(db, { ...zero, operation_id: randomUUID(), previous_operation_id: root, revision: 2,
      company_id: command.company_id, amount_pence: amount, recorded_at_ms: collected + 240000 }, today);
  }
  assert.equal(getDailyCashReportSnapshot(db, '2026-12-12')?.totalIn, 105);
  assert.equal(getDailyCashReportSnapshot(db, today)?.totalIn, 0);
  db.exec(`UPDATE cash_transactions SET cash_day_id=(SELECT id FROM cash_days WHERE date='2026-12-13');
    UPDATE cash_days SET opening_balance=0, closing_balance=CASE WHEN is_closed THEN 0 END;`);
  assert.equal(await repairDecemberDriverCash(db, async () => 'verified.db'), 2);
  assert.equal(getDailyCashReportSnapshot(db, '2026-12-12')?.balance, 105);
  assert.equal(getDailyCashReportSnapshot(db, today)?.totalIn, 0);
  assert.equal(getDailyCashReportSnapshot(db, today)?.openingBalance, 105);
  assert.equal(await repairDecemberDriverCash(db, async () => 'verified.db'), 0);
});

import {createHash} from 'node:crypto';
import {canRetryIncrease,retryCashRoot} from '../integrations/driverCashRecovery.ts';
import {labelCashRows} from './driverCashLabels.ts';

test('approved increase preserves applied credit, replays once and labels both amounts',async()=>{
 const {db,command}=fixture();
 try {
  const initial={...command,amount_pence:18100};
  applyDriverCash(db,initial,'2026-10-07');
  const first=db.prepare('SELECT id,amount FROM payments ORDER BY id').all();
  const rows=()=>labelCashRows(db,db.prepare('SELECT * FROM cash_transactions ORDER BY id').all());
  db.exec(`INSERT INTO invoice_credit_applications(credit_entry_id,invoice_id,amount,reason)
    SELECT id,1,1,'existing' FROM company_credit_entries LIMIT 1`);
  const change={...command,operation_id:randomUUID(),previous_operation_id:command.operation_id,revision:2,amount_pence:53100};
  const digest=createHash('sha256').update(change.operation_id).digest('hex');
  recordDriverCashConflict(db,change,'Factura are Credit Note sau credit aplicat.');
  assert.equal(rows()[0].driver_cash_conflict,'Corecție neaplicată: £181.00 → £531.00');
  assert.equal(canRetryIncrease(db,change.operation_id,'unrelated'),false);
  assert.equal(canRetryIncrease(db,change.operation_id,digest),true);
  await retryCashRoot(db,change.operation_id,async()=>true,()=>true);
  db.exec("CREATE TRIGGER reject_cash BEFORE INSERT ON cash_transactions BEGIN SELECT RAISE(ABORT,'injected');END;");
  assert.throws(()=>applyDriverCash(db,change,'2026-10-07'),/injected/);
  assert.deepEqual(db.prepare('SELECT id,amount FROM payments ORDER BY id').all(),first);
  db.exec('DROP TRIGGER reject_cash');
  for(let i=0;i<2;i++) applyDriverCash(db,change,'2026-10-07');
  assert.equal(canRetryIncrease(db,change.operation_id,digest),false);
  assert.deepEqual(db.prepare('SELECT id,amount FROM payments ORDER BY id').all().slice(0,first.length),first);
  assert.equal((db.prepare('SELECT SUM(amount) n FROM driver_cash_allocations WHERE reversed=0').get() as any).n,531);
  assert.equal((db.prepare('SELECT amount_pence FROM driver_cash_receipts').get() as any).amount_pence,53100);
  assert.deepEqual(rows().map(t=>t.amount),[181,350]);
  assert.equal(rows()[1].driver_cash_correction,'Corecție: £181.00 → £531.00');
  assert.equal(getDailyCashReportSnapshot(db,'2026-10-07')?.totalIn,531);
  assert.throws(()=>applyDriverCash(db,{...change,operation_id:randomUUID(),previous_operation_id:change.operation_id,revision:3,amount_pence:0},'2026-10-07'),/Credit Note/);
  assert.equal(rows().length,2);
 } finally {db.close();}
});
