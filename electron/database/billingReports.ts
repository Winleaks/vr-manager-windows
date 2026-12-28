import type { CustomerDebtReport, DebtInvoice } from '../../src/shared/customerDebt.ts';
import type { SalesIssuer, SalesDayBook, SalesDayBookRow } from '../../src/shared/salesDayBook.ts';
import type Database from 'better-sqlite3';
import { requireIsoDate, requirePositiveInteger } from './businessValidation.ts';
import { getInvoiceFinancialsBatch } from './creditNotes.ts';

export function reportPeriod(from: string, to: string) {
  const start = requireIsoDate(from, 'De la');
  const end = requireIsoDate(to, 'Până la');
  if (start > end) throw new Error('Perioada este inversată.');
  return { start, end };
}
const cents = (value: number) => Math.round(value * 100);

function exportIssuer(db: Database.Database, code: SalesIssuer) {
  if (code !== 'goodness' && code !== 'vatra') throw new Error('Selectează un emitent valid.');
  const issuer = db.prepare('SELECT id, legal_name FROM billing_issuers WHERE code = ?').get(code) as
    { id: number; legal_name: string } | undefined;
  if (!issuer) throw new Error('Emitentul nu există.');
  return issuer;
}

export function customerDebtReport(db: Database.Database, code: SalesIssuer, from: string, to: string): CustomerDebtReport {
  const { start, end } = reportPeriod(from, to);
  const issuer = exportIssuer(db, code);
  const documents = db.prepare(`SELECT i.id, c.id AS companyId, c.name AS customer, s.name AS store,
      ii.reference, i.invoice_date AS issued, i.due_date AS due, i.total_amount AS gross
    FROM invoices i JOIN invoice_identities ii ON ii.invoice_id = i.id
    JOIN stores s ON s.id = i.store_id JOIN companies c ON c.id = s.company_id
    WHERE ii.issuer_id = ? AND i.invoice_date BETWEEN ? AND ? AND i.status != 'cancelled'
      AND i.total_amount > i.paid_amount
    ORDER BY c.name COLLATE NOCASE, c.id, i.invoice_date, ii.reference`).all(issuer.id, start, end) as
    (Omit<DebtInvoice, 'outstanding'> & { id: number })[];
  const balances = getInvoiceFinancialsBatch(db, documents.map(doc => doc.id));
  const invoices: DebtInvoice[] = [];
  for (const { id, ...document } of documents) {
    const { outstanding } = balances.get(id)!;
    if (cents(outstanding) > 0) invoices.push({ ...document, outstanding });
  }
  const balanceDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  return { issuerName: issuer.legal_name, from: start, to: end, balanceDate, invoices };
}

export function salesDayBook(db: Database.Database, code: SalesIssuer, from: string, to: string): SalesDayBook {
  const { start, end } = reportPeriod(from, to);
  const issuer = exportIssuer(db, code);
  const rows = db.prepare(`SELECT ii.reference AS reference, c.name AS customer, i.invoice_date AS issued,
      i.due_date AS due, i.total_amount AS gross, COALESCE(i.vat_amount, 0) AS vat,
      COALESCE(i.vat_net_amount, i.total_amount) AS net
    FROM invoices i JOIN invoice_identities ii ON ii.invoice_id = i.id
    JOIN stores s ON s.id = i.store_id JOIN companies c ON c.id = s.company_id
    WHERE ii.issuer_id = @issuer AND i.invoice_date BETWEEN @start AND @end AND i.status != 'cancelled'
    UNION ALL
    SELECT cn.reference, COALESCE(json_extract(cn.customer_snapshot_json, '$.companyName'), c.name),
      cn.issue_date, NULL, -cn.total_amount, -cn.vat_amount, -cn.net_amount
    FROM credit_notes cn JOIN companies c ON c.id = cn.company_id
    WHERE cn.issuer_id = @issuer AND cn.issue_date BETWEEN @start AND @end AND cn.status = 'issued'
    ORDER BY issued DESC, reference`).all({ issuer: issuer.id, start, end }) as SalesDayBookRow[];
  return { issuerName: issuer.legal_name, periodEnd: end, rows };
}

// Resolve the latest edit once per visible payment instead of scanning the
// entire audit log for each row. Match IDs with the same SQLite affinity as before.
export const paymentRevisionJoin = `
  LEFT JOIN (
    SELECT edited.id AS payment_id, MAX(a.id) AS revision
    FROM billing_audit_events a
    JOIN payments edited ON edited.id = json_extract(a.details, '$.paymentId')
    WHERE a.event_type = 'payment_updated'
    GROUP BY edited.id
  ) revisions ON revisions.payment_id = p.id`;

export function paymentReport(db: Database.Database, from: string, to: string) {
  const { start, end } = reportPeriod(from, to);
  return db.prepare(`SELECT p.*, c.name AS company_name, s.name AS store_name,
    i.invoice_number, bi.legal_name AS issuer_name,
    COALESCE(revisions.revision, 0) AS edit_revision,
    (SELECT GROUP_CONCAT(name, ' ') FROM stores WHERE company_id = c.id) AS company_stores
    FROM payments p JOIN companies c ON c.id = p.company_id
    LEFT JOIN invoices i ON i.id = p.invoice_id LEFT JOIN stores s ON s.id = i.store_id
    LEFT JOIN billing_issuers bi ON bi.id = p.issuer_id
    ${paymentRevisionJoin}
    WHERE p.payment_date BETWEEN ? AND ? ORDER BY p.payment_date DESC, c.name, p.id DESC`).all(start, end);
}

export function outstandingReport(db: Database.Database, companyId: number, issuerId: number, storeId: number) {
  requirePositiveInteger(companyId, 'Compania'); requirePositiveInteger(issuerId, 'Emitentul');
  requirePositiveInteger(storeId, 'Magazinul');
  const invoices = db.prepare(`SELECT i.id, i.invoice_number, i.invoice_date, s.name AS store_name
    FROM invoices i JOIN stores s ON s.id = i.store_id JOIN invoice_identities ii ON ii.invoice_id = i.id
    WHERE s.company_id = ? AND ii.issuer_id = ? AND i.store_id = ? AND i.status != 'cancelled' AND i.total_amount > i.paid_amount
    ORDER BY i.invoice_date, i.id`).all(companyId, issuerId, storeId) as Array<{ id: number; invoice_number: string; invoice_date: string; store_name: string }>;
  const batch = getInvoiceFinancialsBatch(db, invoices.map(row=>row.id));
  const rows = invoices.map(row => ({ ...row, ...batch.get(row.id)! })).filter(row => row.outstanding > 0.005);
  return { rows, total: rows.reduce((sum, row) => sum + cents(row.outstanding), 0) / 100 };
}

export function statementReport(db: Database.Database, companyId: number, issuerId: number, from: string, to: string) {
  requirePositiveInteger(companyId, 'Compania'); requirePositiveInteger(issuerId, 'Emitentul');
  const { start, end } = reportPeriod(from, to);
  const company = db.prepare('SELECT id, name, address FROM companies WHERE id = ?').get(companyId) as {id:number; name:string; address:string} | undefined;
  const issuer = db.prepare('SELECT id, legal_name FROM billing_issuers WHERE id = ?').get(issuerId) as {id:number; legal_name:string} | undefined;
  if (!company || !issuer) throw new Error('Compania sau emitentul nu există.');
  const entries = db.prepare(`
    SELECT i.invoice_date AS date, 'Invoice' AS kind, i.invoice_number AS reference, i.total_amount AS debit, 0 AS credit, i.id,
      s.name AS store_name
    FROM invoices i JOIN stores s ON s.id = i.store_id JOIN invoice_identities ii ON ii.invoice_id = i.id
    WHERE s.company_id = @companyId AND ii.issuer_id = @issuerId AND i.status != 'cancelled' AND i.invoice_date <= @end
    UNION ALL SELECT issue_date, 'Credit Note', reference, 0, total_amount, id, '' FROM credit_notes
    WHERE company_id = @companyId AND issuer_id = @issuerId AND status = 'issued' AND issue_date <= @end
    UNION ALL SELECT p.payment_date, 'Payment', COALESCE(i.invoice_number, 'Advance') || ' / ' || p.method || COALESCE(' / ' || p.bank_name, ''), 0, p.amount, p.id, COALESCE(s.name, '')
    FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id LEFT JOIN stores s ON s.id = i.store_id
    WHERE p.company_id = @companyId AND p.issuer_id = @issuerId AND p.payment_date <= @end
    UNION ALL SELECT t.posted_on, 'Credit transfer', CASE WHEN dest.code='vatra' THEN 'Goodness to Vatra' ELSE 'Vatra to Goodness' END,
      CASE WHEN e.id=t.source_entry_id THEN t.amount_pence/100.0 ELSE 0 END,
      CASE WHEN e.id=t.target_entry_id THEN t.amount_pence/100.0 ELSE 0 END, e.id, ''
    FROM all_credit_transfers t JOIN company_credit_entries target ON target.id=t.target_entry_id
    JOIN billing_issuers dest ON dest.id=target.issuer_id JOIN company_credit_entries e ON e.id IN (t.source_entry_id,t.target_entry_id)
    WHERE e.company_id=@companyId AND e.issuer_id=@issuerId AND t.posted_on<=@end
    ORDER BY date, kind, id`).all({ companyId, issuerId, end }) as Array<{date:string; kind:string; reference:string; debit:number; credit:number; id:number; store_name:string}>;
  const legacyCredit = Number((db.prepare(`SELECT COALESCE(SUM(original_amount),0) AS value FROM company_credit_entries
    WHERE company_id=? AND issuer_id=? AND source_type='legacy' AND status='active' AND id NOT IN (SELECT target_entry_id FROM all_credit_transfers)`).get(companyId,issuerId) as {value:number}).value);
  let balance = 0 - cents(legacyCredit);
  for (const row of entries.filter(row => row.date < start)) balance += cents(row.debit) - cents(row.credit);
  const opening = balance / 100;
  const rows = entries.filter(row => row.date >= start).map(row => {
    balance += cents(row.debit) - cents(row.credit);
    return { ...row, balance: balance / 100 };
  });
  return { company, issuer, from: start, to: end, opening, closing: balance / 100, rows, legacyCredit };
}

export function weeklyBillingStats(db: Database.Database, issuerId: number | undefined, from: string, to: string) {
  const { start, end } = reportPeriod(from, to);
  if (issuerId !== undefined) requirePositiveInteger(issuerId, 'Emitentul');
  const id = issuerId ?? null;
  const scalar = (sql: string) => Number((db.prepare(sql).get(start, end, id, id) as { value:number }).value);
  const invoices = db.prepare(`SELECT i.id FROM invoices i JOIN invoice_identities ii ON ii.invoice_id=i.id
    WHERE i.status != 'cancelled' AND i.total_amount > i.paid_amount AND (? IS NULL OR ii.issuer_id=?)`).all(id, id) as Array<{id:number}>;
  const batch = getInvoiceFinancialsBatch(db, invoices.map(row=>row.id));
  return {
    totalInvoiced: scalar(`SELECT COALESCE(SUM(i.total_amount),0) AS value FROM invoices i JOIN invoice_identities ii ON ii.invoice_id=i.id WHERE i.invoice_date BETWEEN ? AND ? AND (? IS NULL OR ii.issuer_id=?) AND i.status!='cancelled'`),
    totalPaid: scalar(`SELECT COALESCE(SUM(amount),0) AS value FROM payments WHERE payment_date BETWEEN ? AND ? AND (? IS NULL OR issuer_id=?)`),
    totalCredited: scalar(`SELECT COALESCE(SUM(total_amount),0) AS value FROM credit_notes WHERE issue_date BETWEEN ? AND ? AND (? IS NULL OR issuer_id=?) AND status='issued'`),
    totalUnpaid: invoices.reduce((sum,row) => sum + cents(batch.get(row.id)!.outstanding),0)/100,
  };
}
