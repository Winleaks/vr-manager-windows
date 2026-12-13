import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { requireIsoDate } from './businessValidation.ts';
import { validateDriverCashCommand } from './driverCash.ts';
import { carryDriverCashForward, driverCashCollectionDate, getOrCreateClosedDriverCashDay } from './driverCashPosting.ts';

interface InitialCashRow {
  id: number;
  sourceDayId: number;
  rootId: string;
  companyId: number;
  issuerId: number;
  platformDriverId: string;
  platformStoreId: string;
  platformCompanyId: string;
  amount: number;
  collectedAt: string;
  operationId: string;
  request: string;
  result: string;
}

function initialCollectionAmount(db: Database.Database, row: InitialCashRow, collectionDate: string) {
  try {
    // The durable request omits display names. The source identities still need validation.
    const request = validateDriverCashCommand({ ...JSON.parse(row.request), driver_name: '', store_name: '' });
    const result = JSON.parse(row.result);
    if (request.operation_id !== row.operationId || request.root_operation_id !== row.rootId ||
        request.amount_pence <= 0 || request.amount_pence / 100 !== row.amount ||
        result.root_operation_id !== row.rootId || result.revision !== request.revision || result.amount_pence !== request.amount_pence ||
        request.store_id !== row.platformStoreId || request.company_id !== row.platformCompanyId ||
        request.driver_id !== row.platformDriverId) return null;

    // Only a complete chain of zero declarations may precede the first receipt.
    if (request.revision > 1) {
      const lookup = db.prepare(`SELECT request FROM driver_cash_operations
        WHERE operation_id=? AND root_id=? AND state='PROCESSED'`);
      let current = request;
      while (current.revision > 1) {
        const prior = lookup.get(current.previous_operation_id, row.rootId) as { request: string } | undefined;
        if (!prior) return null;
        const zero = validateDriverCashCommand({ ...JSON.parse(prior.request), driver_name: '', store_name: '' });
        if (zero.operation_id !== current.previous_operation_id || zero.root_operation_id !== row.rootId ||
            zero.revision !== current.revision - 1 || zero.amount_pence !== 0 ||
            zero.driver_id !== request.driver_id || zero.store_id !== request.store_id ||
            zero.recorded_at_ms > current.recorded_at_ms) return null;
        current = zero;
      }
    }
    const timestamp = request.collected_at_ms ?? request.recorded_at_ms;
    if (new Date(timestamp).toISOString() !== row.collectedAt || driverCashCollectionDate(timestamp) !== collectionDate) return null;
    return request.amount_pence;
  } catch {
    return null;
  }
}

function getRepairPlan(db: Database.Database, sourceDateInput: string, collectionDateInput: string) {
  const sourceDate = requireIsoDate(sourceDateInput, 'Data înregistrată în casă');
  const collectionDate = requireIsoDate(collectionDateInput, 'Data încasării');
  if (collectionDate >= sourceDate) throw new Error('Data încasării trebuie să fie anterioară datei înregistrate în casă.');

  const candidates = db.prepare(`
    SELECT t.id, t.cash_day_id AS sourceDayId, t.driver_cash_root AS rootId,
           r.company_id AS companyId, r.issuer_id AS issuerId,
           d.supabase_driver_id AS platformDriverId, s.supabase_store_id AS platformStoreId,
           c.supabase_company_id AS platformCompanyId, t.amount, t.driver_recorded_at AS collectedAt,
           o.operation_id AS operationId, o.request, o.result
    FROM cash_transactions t
    JOIN cash_days day ON day.id = t.cash_day_id
    JOIN driver_cash_operations o ON o.root_id = t.driver_cash_root
    JOIN driver_cash_receipts r ON r.root_id = t.driver_cash_root AND r.driver_id = t.reference_id
    JOIN drivers d ON d.id = r.driver_id
    JOIN stores s ON s.id = r.store_id AND s.company_id = r.company_id
    JOIN companies c ON c.id = r.company_id
    WHERE day.date = ? AND t.type = 'IN' AND t.category = 'driver_collection' AND o.state = 'PROCESSED'
      AND t.id = (SELECT MIN(linked.id) FROM cash_transactions linked WHERE linked.driver_cash_root = t.driver_cash_root)
    ORDER BY t.id
  `).all(sourceDate) as InitialCashRow[];

  const rows = candidates.flatMap(row => {
    const amountPence = initialCollectionAmount(db, row, collectionDate);
    return amountPence === null ? [] : [{ ...row, amountPence }];
  });
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('Declarații de casă ambigue.');
  const amountPence = rows.reduce((total, row) => total + row.amountPence, 0);
  if (!Number.isSafeInteger(amountPence)) throw new Error('Suma de mutat depășește limita acceptată.');

  const fingerprint = createHash('sha256').update(JSON.stringify({ sourceDate, collectionDate, rows })).digest('hex');
  const transactions = rows.map(({ id, amountPence }) => ({ id, amountPence }));
  return { rows, preview: { sourceDate, collectionDate, transactions, amountPence, fingerprint } };
}

export function previewDriverCashDateRepair(db: Database.Database, sourceDate: string, collectionDate: string) {
  return getRepairPlan(db, sourceDate, collectionDate).preview;
}

export function applyDriverCashDateRepair(db: Database.Database, sourceDate: string, collectionDate: string, fingerprint: string) {
  return db.transaction(() => {
    const { rows, preview } = getRepairPlan(db, sourceDate, collectionDate);
    if (fingerprint !== preview.fingerprint) throw new Error('Previzualizarea s-a schimbat. Verifică din nou tranzacțiile înainte de aplicare.');
    if (!rows.length) return preview;

    const targetDayId = getOrCreateClosedDriverCashDay(db, preview.collectionDate);
    const move = db.prepare('UPDATE cash_transactions SET cash_day_id = ? WHERE id = ? AND cash_day_id = ?');
    const audit = db.prepare(`
      INSERT INTO billing_audit_events (event_type, issuer_id, company_id, details)
      VALUES ('driver_cash_date_repair', ?, ?, ?)
    `);
    for (const row of rows) {
      if (move.run(targetDayId, row.id, row.sourceDayId).changes !== 1) throw new Error('Tranzacția de casă s-a schimbat.');
      audit.run(row.issuerId, row.companyId, JSON.stringify({
        transactionId: row.id,
        rootId: row.rootId,
        sourceDate: preview.sourceDate,
        collectionDate: preview.collectionDate,
        collectedAt: row.collectedAt,
        amountPence: row.amountPence,
      }));
    }
    carryDriverCashForward(db, preview.collectionDate, preview.amountPence, preview.sourceDate);
    return preview;
  }).immediate();
}

export async function repairDecemberDriverCash(db: Database.Database, backup: () => Promise<string>) {
  const source = '2026-12-13';
  const target = '2026-12-12';
  const preview = previewDriverCashDateRepair(db, source, target);
  if (!preview.transactions.length) return 0;
  const version = db.pragma('data_version', { simple: true });
  await backup();
  return db.transaction(() => {
    if (db.pragma('data_version', { simple: true }) !== version) {
      throw new Error('Baza s-a modificat în timpul backupului.');
    }
    return applyDriverCashDateRepair(db, source, target, preview.fingerprint).transactions.length;
  }).immediate();
}
