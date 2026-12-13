import type Database from 'better-sqlite3';

const collectionDateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function driverCashCollectionDate(milliseconds: number) {
  return collectionDateFormat.format(milliseconds);
}

// An uncreated day had no transactions. Its balance was carried to the next saved day.
export function getOrCreateClosedDriverCashDay(db: Database.Database, cashDate: string) {
  const existing = db.prepare('SELECT id, is_closed FROM cash_days WHERE date = ?').get(cashDate) as
    { id: number; is_closed: number } | undefined;
  if (existing) {
    if (!existing.is_closed) throw new Error('Ziua de casă istorică este încă deschisă.');
    return existing.id;
  }

  const next = db.prepare('SELECT opening_balance FROM cash_days WHERE date > ? ORDER BY date LIMIT 1').get(cashDate) as
    { opening_balance: number } | undefined;
  if (!next) throw new Error('Lipsește ziua de casă ulterioară.');
  return Number(db.prepare(`
    INSERT INTO cash_days (date, opening_balance, closing_balance, is_closed, closed_at)
    VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)
  `).run(cashDate, next.opening_balance, next.opening_balance).lastInsertRowid);
}

// Run inside the transaction that inserts or moves the receipt. For a move, the
// source day's lower cash inflow cancels its higher opening balance.
export function carryDriverCashForward(
  db: Database.Database,
  cashDate: string,
  amountPence: number,
  transferFromDate?: string,
) {
  const amount = amountPence / 100;
  const lastDate = transferFromDate ?? '9999-12-31';
  db.prepare(`
    UPDATE cash_days SET opening_balance = ROUND(opening_balance + ?, 2)
    WHERE date > ? AND date <= ?
  `).run(amount, cashDate, lastDate);
  db.prepare(`
    UPDATE cash_days SET closing_balance = ROUND(closing_balance + ?, 2)
    WHERE date >= ? AND date <= ? AND date <> ? AND is_closed = 1 AND closing_balance IS NOT NULL
  `).run(amount, cashDate, lastDate, transferFromDate ?? '');
  db.prepare(`
    INSERT INTO driver_cash_report_invalidations (cash_day_id)
    SELECT id FROM cash_days WHERE date >= ? AND date <= ?
    ON CONFLICT (cash_day_id) DO UPDATE SET invalidated_at = CURRENT_TIMESTAMP
  `).run(cashDate, lastDate);
}
