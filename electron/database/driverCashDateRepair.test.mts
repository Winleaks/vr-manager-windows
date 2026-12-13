import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { ensureBillingIssuerSchema } from './billingIssuers.ts';
import { driverCashRequest, installDriverCash, type DriverCashCommand } from './driverCash.ts';
import { repairDecemberDriverCash, applyDriverCashDateRepair, previewDriverCashDateRepair } from './driverCashDateRepair.ts';
import { initialSchema } from './schema.ts';

const collectionDate = '2026-12-12';
const sourceDate = '2026-12-13';
const collectedAt = '2026-12-12T21:15:00.000Z';
const importedAt = '2026-12-13 07:10:00';

function seed(db: Database.Database) {
  db.exec(initialSchema);
  ensureBillingIssuerSchema(db);
  installDriverCash(db);
  db.exec(`
    INSERT INTO clients (id, name) VALUES (1, 'Client');
    INSERT INTO cash_days (id, date, opening_balance, closing_balance, is_closed, closed_at) VALUES
      (1, '2026-12-12', 100, 110, 1, '2026-12-13 00:00:00'),
      (2, '2026-12-13', 110, 157.55, 1, '2026-12-13 20:00:00'),
      (3, '2026-12-14', 157.55, NULL, 0, NULL);
    INSERT INTO cash_transactions (cash_day_id, type, category, amount) VALUES (1, 'IN', 'other_collection', 10);
    INSERT INTO cash_day_events (cash_day_id, event_type, balance) VALUES (1, 'automatic_close', 110), (2, 'manual_close', 157.55);
  `);
  const { id: issuerId } = db.prepare('SELECT id FROM billing_issuers ORDER BY id LIMIT 1').get() as { id: number };
  const companyId = randomUUID();
  const storeId = randomUUID();
  const driverId = randomUUID();
  db.prepare("INSERT INTO companies (id, client_id, name, supabase_company_id, issuer_id) VALUES (1, 1, 'Company', ?, ?)").run(companyId, issuerId);
  db.prepare("INSERT INTO stores (id, company_id, name, supabase_store_id) VALUES (1, 1, 'Store', ?)").run(storeId);
  db.prepare("INSERT INTO drivers (id, name, supabase_driver_id) VALUES (1, 'Driver', ?)").run(driverId);

  const recordOperation = db.prepare("INSERT INTO driver_cash_operations (operation_id, root_id, request, state, result) VALUES (?, ?, ?, 'PROCESSED', ?)");
  const recordReceipt = db.prepare('INSERT INTO driver_cash_receipts VALUES (?, ?, 1, 1, 1, 1, ?, ?, ?)');
  const recordCash = db.prepare(`
    INSERT INTO cash_transactions (cash_day_id, type, category, amount, reference_id, driver_cash_root, driver_recorded_at, created_at)
    VALUES (2, 'IN', 'driver_collection', ?, 1, ?, ?, ?)
  `);
  function seedReceipt(amountPence: number, collectionTimestamp: string) {
    const rootId = randomUUID();
    const collectionMs = Date.parse(collectionTimestamp);
    const command: DriverCashCommand = {
      operation_id: rootId, root_operation_id: rootId, previous_operation_id: null, revision: 1,
      collected_at_ms: collectionMs, recorded_at_ms: Date.parse('2026-12-13T07:09:00Z'), amount_pence: amountPence,
      driver_id: driverId, driver_name: 'Driver', store_id: storeId, store_name: 'Store', company_id: companyId,
    };
    recordOperation.run(rootId, rootId, driverCashRequest(command), JSON.stringify({ root_operation_id: rootId, revision: 1, amount_pence: amountPence }));
    recordReceipt.run(rootId, rootId, issuerId, amountPence, collectionMs);
    const { lastInsertRowid } = recordCash.run(amountPence / 100, rootId, collectionTimestamp, importedAt);
    return { id: Number(lastInsertRowid), rootId, command };
  }

  const original = seedReceipt(2555, collectedAt);
  const correctionId = randomUUID();
  const correction = { ...original.command, operation_id: correctionId, revision: 2, previous_operation_id: original.rootId, amount_pence: 3055 };
  recordOperation.run(correctionId, original.rootId, driverCashRequest(correction), JSON.stringify({ root_operation_id: original.rootId, revision: 2, amount_pence: 3055 }));
  db.prepare('UPDATE driver_cash_receipts SET latest_operation_id = ?, revision = 2, amount_pence = 3055 WHERE root_id = ?').run(correctionId, original.rootId);
  const delta = Number(recordCash.run(5, original.rootId, collectedAt, importedAt).lastInsertRowid);
  const sunday = seedReceipt(1700, '2026-12-13T06:00:00.000Z');
  const payment = db.prepare("INSERT INTO payments (company_id, issuer_id, amount, payment_date, method) VALUES (1, ?, 30.55, '2026-12-12', 'cash')").run(issuerId);
  db.prepare('INSERT INTO driver_cash_allocations (root_id, operation_id, payment_id, amount) VALUES (?, ?, ?, 30.55)').run(original.rootId, correctionId, payment.lastInsertRowid);
  return { original, delta, sunday };
}

function days(db: Database.Database) {
  return db.prepare('SELECT date, opening_balance AS opening, closing_balance AS closing, is_closed AS closed, closed_at FROM cash_days ORDER BY date').all();
}

test('reattributes only the initial late cash row, preserving payment allocations, closure and the source closing balance', t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  const { original, delta, sunday } = seed(db);
  const beforeDays = days(db);
  const payment = db.prepare('SELECT * FROM payments').get();
  const allocation = db.prepare('SELECT * FROM driver_cash_allocations').get();
  const closingEvents = db.prepare('SELECT * FROM cash_day_events ORDER BY id').all();
  const preview = previewDriverCashDateRepair(db, sourceDate, collectionDate);
  assert.deepEqual(preview.transactions, [{ id: original.id, amountPence: 2555 }]);
  assert.deepEqual(days(db), beforeDays);

  assert.deepEqual(applyDriverCashDateRepair(db, sourceDate, collectionDate, preview.fingerprint), preview);
  assert.deepEqual(days(db), [
    { date: collectionDate, opening: 100, closing: 135.55, closed: 1, closed_at: '2026-12-13 00:00:00' },
    { date: sourceDate, opening: 135.55, closing: 157.55, closed: 1, closed_at: '2026-12-13 20:00:00' },
    { date: '2026-12-14', opening: 157.55, closing: null, closed: 0, closed_at: null },
  ]);
  assert.deepEqual(db.prepare('SELECT id, cash_day_id, created_at FROM cash_transactions WHERE driver_cash_root IS NOT NULL ORDER BY id').all(), [
    { id: original.id, cash_day_id: 1, created_at: importedAt },
    { id: delta, cash_day_id: 2, created_at: importedAt },
    { id: sunday.id, cash_day_id: 2, created_at: importedAt },
  ]);
  assert.deepEqual(db.prepare('SELECT * FROM payments').get(), payment);
  assert.deepEqual(db.prepare('SELECT * FROM driver_cash_allocations').get(), allocation);
  assert.deepEqual(db.prepare('SELECT * FROM cash_day_events ORDER BY id').all(), closingEvents);
  assert.deepEqual(db.prepare('SELECT cash_day_id FROM driver_cash_report_invalidations ORDER BY cash_day_id').all(), [{ cash_day_id: 1 }, { cash_day_id: 2 }]);
  const audit = db.prepare("SELECT details FROM billing_audit_events WHERE event_type = 'driver_cash_date_repair'").get() as { details: string };
  assert.equal(JSON.parse(audit.details).transactionId, original.id);

  assert.throws(() => applyDriverCashDateRepair(db, sourceDate, collectionDate, preview.fingerprint), /Previzualizarea s-a schimbat/);
  const remaining = previewDriverCashDateRepair(db, sourceDate, collectionDate);
  assert.equal(remaining.transactions.length, 0);
  assert.equal(applyDriverCashDateRepair(db, sourceDate, collectionDate, remaining.fingerprint).amountPence, 0);
});

test('excludes malformed source evidence and rolls back movement, balance changes and audit together', t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  const { original } = seed(db);
  const preview = previewDriverCashDateRepair(db, sourceDate, collectionDate);
  db.prepare("UPDATE driver_cash_operations SET request = '{' WHERE operation_id = ?").run(original.rootId);
  assert.equal(previewDriverCashDateRepair(db, sourceDate, collectionDate).transactions.length, 0);
  assert.throws(() => applyDriverCashDateRepair(db, sourceDate, collectionDate, preview.fingerprint), /Previzualizarea s-a schimbat/);
  assert.throws(() => previewDriverCashDateRepair(db, collectionDate, sourceDate), /anterioară/);
  db.prepare('UPDATE driver_cash_operations SET request = ? WHERE operation_id = ?').run(driverCashRequest(original.command), original.rootId);
  db.exec("CREATE TRIGGER reject_invalidation BEFORE INSERT ON driver_cash_report_invalidations BEGIN SELECT RAISE(ABORT, 'injected'); END;");
  const beforeDays = days(db);
  assert.throws(() => applyDriverCashDateRepair(db, sourceDate, collectionDate, preview.fingerprint), /injected/);
  assert.deepEqual(days(db), beforeDays);
  assert.deepEqual(previewDriverCashDateRepair(db, sourceDate, collectionDate), preview);
  assert.equal(db.prepare("SELECT count(*) AS n FROM billing_audit_events WHERE event_type = 'driver_cash_date_repair'").pluck().get(), 0);
});

test('CLI previews without a write and keeps a verified pre-repair SQLite snapshot', t => {
  const directory = mkdtempSync(join(tmpdir(), 'driver-cash-repair-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const databasePath = join(directory, 'test.db');
  const db = new Database(databasePath);
  const { original } = seed(db);
  db.close();
  const cli = fileURLToPath(new URL('../../scripts/repairDriverCashDates.mjs', import.meta.url));
  const run = (...flags: string[]) => spawnSync(process.execPath, [
    '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', cli, databasePath, sourceDate, collectionDate, ...flags,
  ], { encoding: 'utf8' });

  const dryRun = run();
  assert.equal(dryRun.status, 0, dryRun.stderr);
  const preview = JSON.parse(dryRun.stdout);
  assert.deepEqual(preview.transactions, [{ id: original.id, amountPence: 2555 }]);
  assert.deepEqual(readdirSync(directory), ['test.db']);
  const denied = run('--apply', 'wrong');
  assert.equal(denied.status, 1);
  assert.deepEqual(readdirSync(directory), ['test.db']);

  const applied = run('--apply', preview.fingerprint);
  assert.equal(applied.status, 0, applied.stderr);
  const { backupPath, moved } = JSON.parse(applied.stdout);
  assert.equal(moved, 1);
  const backup = new Database(backupPath, { readonly: true, fileMustExist: true });
  try {
    assert.equal(backup.pragma('integrity_check', { simple: true }), 'ok');
    assert.deepEqual(previewDriverCashDateRepair(backup, sourceDate, collectionDate), preview);
  } finally {
    backup.close();
  }
  assert.deepEqual(JSON.parse(run().stdout).transactions, []);
});

test('December startup skips repeat backups and requires a successful snapshot before moving receipts', async t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  seed(db);
  const failed = async () => { throw new Error('backup failed'); };
  await assert.rejects(repairDecemberDriverCash(db, failed), /backup failed/);
  assert.equal(await repairDecemberDriverCash(db, async () => 'verified.db'), 1);
  assert.equal(await repairDecemberDriverCash(db, failed), 0);
});
