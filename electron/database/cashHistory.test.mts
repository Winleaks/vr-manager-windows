import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { getCashTransactionsByDateRange } from './cashHistory.ts';
import { installDriverCash } from './driverCash.ts';
import { driverCashIndexes, initialSchema } from './schema.ts';

test('cash history filters driver receipts and corrections by their cash day after synchronization', () => {
  const db = new Database(':memory:');
  try {
    db.exec(initialSchema);
    installDriverCash(db);
    db.exec(`
      INSERT INTO cash_days (id, date, is_closed) VALUES (1, '2026-12-12', 1), (2, '2026-12-13', 0);
      INSERT INTO cash_transactions (
        id, cash_day_id, type, category, amount, created_at, driver_cash_root, driver_recorded_at
      ) VALUES
        (1, 1, 'IN', 'driver_collection', 50, datetime('2026-12-13 09:00:00', 'utc'), 'receipt', '2026-12-12T16:30:00Z'),
        (2, 2, 'OUT', 'driver_collection', 10, datetime('2026-12-13 10:00:00', 'utc'), 'receipt', '2026-12-12T16:30:00Z'),
        (3, 1, 'IN', 'driver_collection', 20, datetime('2026-12-13 08:00:00', 'utc'), NULL, NULL);
    `);

    const history = (start: string, end = start) => getCashTransactionsByDateRange(db, start, end, 'driver_collection')
      .map(({ id, transaction_date }) => ({ id, transaction_date }));
    assert.deepEqual(history('2026-12-12'), [{ id: 1, transaction_date: '2026-12-12' }]);
    assert.deepEqual(history('2026-12-13'), [
      { id: 2, transaction_date: '2026-12-13' },
      { id: 3, transaction_date: '2026-12-13' },
    ]);
    assert.deepEqual(history('2026-12-12', '2026-12-13').map(({ id }) => id), [2, 3, 1]);
  } finally {
    db.close();
  }
});

test('cash history matches exact local days across DST, legacy dates and delayed imports', () => {
  const db = new Database(':memory:');
  try {
    db.exec(initialSchema);
    db.exec(`
      INSERT INTO cash_days(id,date) VALUES (1,'2025-01-01'), (2,'2026-03-29');
      INSERT INTO cash_transactions(cash_day_id,type,category,amount,created_at) VALUES
        (1,'IN','other_collection',10,'2026-03-28T23:50:00Z'),
        (1,'IN','other_collection',11,'2026-03-30T01:20:00+14:00'),
        (1,'IN','other_collection',12,julianday('2026-03-29 12:00:00')),
        (1,'IN','other_collection',13,'2026-03-29 23:59:59'),
        (2,'OUT','purchase',10,'2026-03-29 10:00:00'),
        (2,'IN','other_collection',14,'now'),
        (2,'IN','other_collection',15,NULL);
    `);
    const local = db.prepare(`SELECT id FROM cash_transactions WHERE category='other_collection'
      AND date(created_at,'localtime') = '2026-03-29' ORDER BY created_at DESC`).all().map((row: any) => row.id);
    const read = () => getCashTransactionsByDateRange(db,'2026-03-29','2026-03-29','driver_collection').map(row => row.id);
    assert.deepEqual(read(), local);
    installDriverCash(db);
    db.exec(`INSERT INTO cash_transactions(id,cash_day_id,type,category,amount,created_at,driver_cash_root)
      VALUES (8,2,'IN','driver_collection',10,'2026-06-01','late'),
        (9,1,'IN','driver_collection',20,'2026-03-29 12:00:00','old')`);
    db.exec(driverCashIndexes);
    db.exec(driverCashIndexes);
    assert.deepEqual(read(), [8, ...local]);
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');
  } finally {
    db.close();
  }
});
