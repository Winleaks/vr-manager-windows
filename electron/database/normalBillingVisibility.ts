import { installInvoiceHandoffs } from './invoiceHandoffs.ts';
import type Database from 'better-sqlite3';

// Explicitly approved replication metadata only; never contains vault documents,
// assignment keys, names, balances or the protected register's encryption key.
export function installNormalBillingVisibility(db: Database.Database) {
  installInvoiceHandoffs(db);
  db.exec(`CREATE TABLE IF NOT EXISTS normal_billing_visibility (
    company_id INTEGER PRIMARY KEY REFERENCES companies(id), hidden INTEGER NOT NULL CHECK(hidden IN (0,1)));
    CREATE TABLE IF NOT EXISTS normal_billing_visibility_state (
      id INTEGER PRIMARY KEY CHECK(id=1), ready INTEGER NOT NULL CHECK(ready IN (0,1)));
    INSERT OR IGNORE INTO normal_billing_visibility_state(id,ready) VALUES(1,0);`);
}

export function normalBillingVisibilityReady(db: Database.Database): boolean {
  return (db.prepare('SELECT ready FROM normal_billing_visibility_state WHERE id=1').get() as { ready: number } | undefined)?.ready === 1;
}

export function invalidateNormalBillingVisibility(db: Database.Database) {
  db.prepare('UPDATE normal_billing_visibility_state SET ready=0 WHERE id=1').run();
}

export function replaceNormalBillingVisibility(db: Database.Database, hiddenIds: number[]) {
  if (hiddenIds.some(id => !Number.isSafeInteger(id) || id <= 0)) throw Error('Companie invalidă pentru vizibilitatea facturării.');
  db.transaction(() => {
    db.prepare('DELETE FROM normal_billing_visibility').run();
    const insert = db.prepare('INSERT INTO normal_billing_visibility(company_id,hidden) VALUES(?,1)');
    for (const id of new Set(hiddenIds)) insert.run(id);
    db.prepare('UPDATE normal_billing_visibility_state SET ready=1 WHERE id=1').run();
  })();
}

export function assertNormalBillingVisibilityReady(db: Database.Database) {
  if (!normalBillingVisibilityReady(db)) throw Error('Vizibilitatea facturării nu este încă verificată. Pe Writer verifică legătura cu Drive; pe Viewer sincronizează baza de date actualizată de Writer.');
}

// A read-only projection: every nested query and aggregate sees the same scope.
// No TEMP views, connection mutation or historical row updates. Internal writes
// and protected assignment management keep the authoritative raw connection.
// Restrict the two root sets before SQLite materializes them for the nested
// invoice, payment and credit queries. All access predicates remain mandatory.
function billingScope(companyId?: number, lookupInvoices = false) {
  // Only a positive integer literal may enter this SQL prefix. The calling
  // queries keep their own positional bindings.
  if (companyId !== undefined && (!Number.isSafeInteger(companyId) || companyId <= 0)) {
    throw Error('Identificatorul companiei este invalid.');
  }
  const storeFilter = companyId === undefined ? '' : `s.company_id=${companyId} AND `;
  const companyFilter = companyId === undefined ? '' : `c.id=${companyId} AND `;
  // For targeted reads, check just the requested invoice IDs against
  // the same visibility rules without building a list of every invoice.
  const visibleId = (id: string) => lookupInvoices
    ? `EXISTS(SELECT 1 FROM visible_invoice_ids v_id WHERE v_id.id=${id})`
    : `${id} IN (SELECT id FROM visible_invoice_ids)`;
  const linkedInvoice = (table: string) => lookupInvoices
    ? visibleId('main.' + table + '.invoice_id')
    : 'invoice_id IN (SELECT id FROM invoices)';
  return `visible_invoice_ids AS ${lookupInvoices ? 'NOT MATERIALIZED' : ''} (
  SELECT i.id FROM main.invoices i JOIN main.stores s ON s.id=i.store_id
  WHERE ${storeFilter}NOT EXISTS(SELECT 1 FROM main.invoice_handoffs h WHERE h.invoice_id=i.id AND h.state='prepared')
  AND (NOT EXISTS(SELECT 1 FROM main.normal_billing_visibility v WHERE v.company_id=s.company_id AND v.hidden=1)
    OR EXISTS(SELECT 1 FROM main.invoice_handoffs h WHERE h.invoice_id=i.id AND h.state='ready'))),
  companies AS (SELECT c.* FROM main.companies c WHERE ${companyFilter}(NOT EXISTS
    (SELECT 1 FROM main.normal_billing_visibility v WHERE v.company_id=c.id AND v.hidden=1)
    OR EXISTS(SELECT 1 FROM main.invoices i JOIN main.stores s ON s.id=i.store_id WHERE s.company_id=c.id AND ${visibleId('i.id')}))),
  clients AS (SELECT cl.* FROM main.clients cl WHERE NOT EXISTS(SELECT 1 FROM main.companies c WHERE c.client_id=cl.id)
    OR EXISTS(SELECT 1 FROM companies c WHERE c.client_id=cl.id)),
  stores AS (SELECT s.* FROM main.stores s WHERE s.company_id IN (SELECT id FROM companies)
    AND (NOT EXISTS(SELECT 1 FROM main.normal_billing_visibility v WHERE v.company_id=s.company_id AND v.hidden=1)
      OR EXISTS(SELECT 1 FROM main.invoices i WHERE i.store_id=s.id AND ${visibleId('i.id')}))),
  invoices AS (SELECT * FROM main.invoices WHERE ${visibleId('main.invoices.id')}),
  invoice_items AS (SELECT * FROM main.invoice_items WHERE ${linkedInvoice('invoice_items')}),
  invoice_identities AS (SELECT * FROM main.invoice_identities WHERE invoice_id IN (SELECT id FROM invoices)),
  invoice_drive_identity AS (SELECT * FROM main.invoice_drive_identity WHERE ${linkedInvoice('invoice_drive_identity')}),
  invoice_replacements AS (SELECT * FROM main.invoice_replacements WHERE cancelled_invoice_id IN (SELECT id FROM invoices) AND replacement_invoice_id IN (SELECT id FROM invoices)),
  payments AS (SELECT * FROM main.payments WHERE company_id IN (SELECT id FROM companies) AND (invoice_id IS NULL OR ${linkedInvoice('payments')})),
  credit_notes AS (SELECT n.* FROM main.credit_notes n WHERE n.company_id IN (SELECT id FROM companies) AND NOT EXISTS(SELECT 1 FROM main.credit_note_invoice_links l WHERE l.credit_note_id=n.id AND ${lookupInvoices ? 'NOT ' + visibleId('l.invoice_id') : 'l.invoice_id NOT IN (SELECT id FROM invoices)'})),
  credit_note_items AS (SELECT * FROM main.credit_note_items WHERE credit_note_id IN (SELECT id FROM credit_notes)),
  credit_note_invoice_links AS (SELECT * FROM main.credit_note_invoice_links WHERE credit_note_id IN (SELECT id FROM credit_notes) AND invoice_id IN (SELECT id FROM invoices)),
  company_issuer_credits AS (SELECT * FROM main.company_issuer_credits WHERE company_id IN (SELECT id FROM companies)),
  company_credit_entries AS (SELECT * FROM main.company_credit_entries WHERE company_id IN (SELECT id FROM companies)),
  invoice_credit_applications AS (SELECT * FROM main.invoice_credit_applications WHERE ${linkedInvoice('invoice_credit_applications')}),
  document_sync_queue AS (SELECT * FROM main.document_sync_queue WHERE
    (kind='invoice' AND ${lookupInvoices ? visibleId('main.document_sync_queue.document_id') : 'document_id IN (SELECT id FROM invoices)'}) OR
    (kind='credit_note' AND ${lookupInvoices
      ? 'EXISTS(SELECT 1 FROM credit_notes cn WHERE cn.id=main.document_sync_queue.document_id)'
      : 'document_id IN (SELECT id FROM credit_notes)'}))`;
}

export function normalBillingReadDatabase(db: Database.Database, companyId?: number, mode?: 'lookup'): Database.Database {
  const scope = billingScope(companyId, mode === 'lookup');
  return { prepare(sql: string) {
    assertNormalBillingVisibilityReady(db);
    if (!/^\s*SELECT\b/i.test(sql)) throw Error('Proiecția facturării acceptă numai citiri SELECT.');
    const statement = db.prepare(`WITH ${scope} ${sql}`);
    if (!statement.readonly) throw Error('Scriere interzisă în proiecția facturării.');
    return statement;
  } } as Database.Database;
}
