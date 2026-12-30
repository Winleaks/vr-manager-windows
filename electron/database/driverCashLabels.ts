import type Database from 'better-sqlite3';

const pounds = (pence: number) => '£' + (pence / 100).toFixed(2);

export function correctionLabel(before: number, after: number, blocked = false) {
  return `Corecție${blocked ? ' neaplicată' : ''}: ${pounds(before)} → ${pounds(after)}`;
}

// A receipt can span cash days. Reconstruct each posting in insertion order,
// including earlier days outside the displayed period. Never change the ledger.
export function driverCashLabels(db: Database.Database, ids: number[], showConflicts = true) {
  const labels = new Map<number, { correction?: string; conflict?: string }>();
  if (!ids.length || !db.prepare("SELECT 1 FROM sqlite_master WHERE name='driver_cash_operations'").get()) return labels;
  const rows = db.prepare(`
    SELECT t.id, t.driver_cash_root AS root, t.type, t.amount,
      CASE WHEN json_valid(o.request) THEN json_extract(o.request,'$.amount_pence') END AS initial
    FROM cash_transactions t
    LEFT JOIN driver_cash_operations o ON o.operation_id=t.driver_cash_root
    WHERE t.driver_cash_root IN (
      SELECT driver_cash_root FROM cash_transactions WHERE id IN (SELECT value FROM json_each(?))
    ) ORDER BY t.id
  `).all(JSON.stringify(ids)) as {id:number;root:string;type:string;amount:number;initial:number|null}[];
  const totals = new Map<string, number>();
  const latest = new Map<string, number>();
  for (const row of rows) {
    const before = totals.get(row.root) ?? 0;
    const after = before + Math.round(row.amount * 100) * (row.type === 'OUT' ? -1 : 1);
    if (totals.has(row.root) || row.initial === 0) {
      labels.set(row.id, { correction: correctionLabel(before, after) });
    }
    totals.set(row.root, after);
    latest.set(row.root, row.id);
  }
  if (showConflicts && latest.size) {
    for (const item of driverCashConflicts(db)) {
      const id = latest.get(item.root_id);
      if (id != null && item.conflict) labels.set(id, {...labels.get(id), conflict:item.conflict});
    }
  }
  return labels;
}

export function driverCashConflicts(db: Database.Database) {
  const rows = db.prepare(`
    SELECT o.operation_id,o.root_id,o.result,r.amount_pence AS before,
      CASE WHEN json_valid(o.request) THEN json_extract(o.request,'$.amount_pence') END AS requested
    FROM driver_cash_operations o LEFT JOIN driver_cash_receipts r ON r.root_id=o.root_id
    WHERE o.state='CONFLICT' ORDER BY o.rowid
  `).all() as {operation_id:string;root_id:string;result:string;before:number|null;requested:number|null}[];
  return rows.map(({before,requested,...row}) => ({
    ...row, conflict: before != null && requested != null && Number.isSafeInteger(requested)
      ? correctionLabel(before,requested,true) : undefined,
  }));
}

export function labelCashRows(db: Database.Database, rows: any[]) {
  const labels = driverCashLabels(db, rows.filter(row => row.driver_cash_root).map(row => row.id));
  for (const row of rows) {
    const label = labels.get(row.id);
    if (label) Object.assign(row, {driver_cash_correction:label.correction, driver_cash_conflict:label.conflict});
  }
  return rows;
}
