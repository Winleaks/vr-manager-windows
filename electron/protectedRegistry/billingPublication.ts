import type { PublicationReceipts } from './publicationReceipts.ts';
import { getInvoiceFinancialsBatch } from '../database/creditNotes.ts';
import { readInvoiceTermsBatch } from '../database/invoicePaymentTerms.ts';
import type Database from 'better-sqlite3';
import { invoicePaymentTerms, type InvoicePaymentTerms } from '../../src/shared/invoicePaymentTerms.ts';
import { moneyInPence } from '../database/billingPublication.ts';
import type { ProtectedInvoice, ProtectedRegistryVault } from './types.ts';
import type { PendingProtectedSave } from './outbox.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DRIVE_FILE_ID = /^[A-Za-z0-9_-]{10,200}$/;
const MAX_PLATFORM_REVISION = 9_007_199_254_740_991;
const PROTECTED_ID_DIGITS = 14;
const CLIENT_DOCUMENT_REVISION_OFFSET = 2000;

export interface ProtectedBillingDelivery {
  source_id: string;
  company_id: string;
  revision: number;
  credit: number;
  invoices: Array<InvoicePaymentTerms & {
    id: string;
    store_id: string;
    number: string;
    date: string;
    total: number;
    paid: number;
    credited: number;
    applied_credit: number;
    outstanding: number;
    cancelled: boolean;
    drive_file_id: string | null;
  }>;
  deleted: string[];
}

export interface BillingPublicationClient {
  request<T = unknown>(action: string, payload?: unknown, idempotencyKey?: string): Promise<T>;
}

// Kept only in main-process memory. The encrypted outbox remains the durable
// source of accepted work; no protected company list is added to SQLite.
export function protectedPublicationCompanyIds(pending: PendingProtectedSave) {
  const keys = new Set<string>();
  for (const row of pending.vault.driverCashReceipts || []) {
    if (row.operations.some(operation => operation.operationId === pending.operationId)) keys.add(row.companyKey);
  }
  for (const row of [...pending.vault.payments, ...pending.vault.creditApplications, ...pending.vault.creditNotes]) {
    if (row.operationId === pending.operationId) keys.add(row.companyKey);
  }
  for (const job of pending.documents) {
    const row = (job.type === 'invoice' ? pending.vault.invoices : pending.vault.creditNotes).find(row => row.id === job.id);
    if (row) keys.add(row.companyKey);
  }
  return [...keys].map(externalCompanyId).filter((id): id is string => id !== null);
}

export interface ProtectedPublicationOptions {
  receipts?: PublicationReceipts;
  priorityCompanyIds?: ReadonlySet<string>;
  lastPublished?: ReadonlyMap<string, number>;
  prepareDocuments?: (companyId: string, invoices: readonly ProtectedInvoice[]) => Promise<ReadonlyMap<string, string>>;
  shouldContinue?: () => boolean;
  onPublished?: (companyId: string) => void;
  assertCurrent?: () => void;
}

function externalCompanyId(companyKey: string) {
  const prefix = 'vrbaker:';
  if (!companyKey.startsWith(prefix)) return null;
  const id = companyKey.slice(prefix.length);
  return UUID.test(id) ? id.toLowerCase() : null;
}

export function protectedBillingInvoiceId(invoice: Pick<ProtectedInvoice, 'series' | 'sequenceNumber'>) {
  if (!Number.isSafeInteger(invoice.sequenceNumber) || invoice.sequenceNumber < 1) {
    throw new Error('Numărul facturii din registrul separat este invalid.');
  }
  const sequence = String(invoice.sequenceNumber);
  if (sequence.length > PROTECTED_ID_DIGITS) throw new Error('Numărul facturii depășește limita de publicare.');
  const prefix = invoice.series === 'TGBL' ? '8' : invoice.series === 'VRL' ? '9' : null;
  if (!prefix) throw new Error('Seria facturii din registrul separat este invalidă.');
  return `${prefix}${sequence.padStart(PROTECTED_ID_DIGITS, '0')}`;
}

export function protectedBillingRevision(vault: Pick<ProtectedRegistryVault, 'revision' | 'updatedAt'>) {
  const updatedAt = Date.parse(vault.updatedAt);
  if (!Number.isSafeInteger(updatedAt) || updatedAt < 1 || !Number.isSafeInteger(vault.revision) || vault.revision < 0) {
    throw new Error('Versiunea registrului separat este invalidă.');
  }
  // Wall-clock milliseconds create a namespace far above legacy SQLite queue
  // revisions. The extra offset keeps the client-document snapshot newer than
  // the metadata-only snapshot published by v0.1.119 for the same vault.
  const revision = updatedAt * 1000 + CLIENT_DOCUMENT_REVISION_OFFSET + (vault.revision % 1000);
  if (!Number.isSafeInteger(revision) || revision < 1 || revision > MAX_PLATFORM_REVISION) {
    throw new Error('Versiunea registrului separat depășește limita platformei.');
  }
  return revision;
}

// Index only the immutable vault passed to this publication. SQLite mappings,
// transferred invoices and portal document IDs must be read again after awaits.
function publicationIndex(vault: ProtectedRegistryVault) {
  const invoices = new Map<string, ProtectedInvoice[]>();
  const applied = new Map<string, number>();
  const credit = new Map<string, number>();
  for (const row of vault.invoices) {
    const group = invoices.get(row.companyKey) ?? [];
    group.push(row);
    invoices.set(row.companyKey, group);
  }
  for (const row of vault.creditApplications) {
    if (!row.reversedAt && !row.testEntry) applied.set(row.invoiceId, (applied.get(row.invoiceId) ?? 0) + row.amount);
  }
  for (const row of vault.creditEntries) {
    if (!row.testEntry) credit.set(row.companyKey, (credit.get(row.companyKey) ?? 0) + row.availableAmount);
  }
  return { invoices, applied, credit };
}

function handoffInvoices(db: Database.Database, companyId: number): ProtectedBillingDelivery['invoices'] {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='invoice_handoffs'").get()) return [];
  const rows = db.prepare(`SELECT i.id,i.invoice_number,i.invoice_date,i.total_amount,i.paid_amount,i.status,i.drive_file_id,s.supabase_store_id FROM invoices i JOIN stores s ON s.id=i.store_id
    JOIN invoice_handoffs h ON h.invoice_id=i.id AND h.state='ready' WHERE s.company_id=?`).all(companyId) as Array<{id:number;supabase_store_id:string;invoice_number:string;invoice_date:string;total_amount:number;paid_amount:number;status:string;drive_file_id:string|null}>;
  const ids = rows.map(row => row.id);
  const financials = getInvoiceFinancialsBatch(db, ids);
  const terms = readInvoiceTermsBatch(db, ids);
  return rows.map(row => {
    if (!UUID.test(row.supabase_store_id || '')) throw Error('Magazinul facturii normale nu mai este asociat platformei.');
    const financial = financials.get(row.id);
    if (!financial) throw Error('Factura nu există.');
    return { id:String(row.id), store_id:row.supabase_store_id,number:row.invoice_number,date:row.invoice_date,
      ...terms(row), total:moneyInPence(row.total_amount),paid:moneyInPence(row.paid_amount),
      credited:moneyInPence(financial.creditedAmount),applied_credit:moneyInPence(financial.appliedCredit),
      outstanding:row.status==='cancelled'?0:moneyInPence(financial.outstanding),cancelled:row.status==='cancelled',drive_file_id:row.status==='cancelled'?null:row.drive_file_id };
  });
}

/** Prepare normal destinations before atomically replacing protected portal rows. */
export async function prepareTransferredPortalDocuments(
  db: Database.Database, companyExternalId: string,
  upload: (invoiceId: number) => Promise<{ success: boolean; error?: string }>,
  assertCurrent: () => void,
) {
  const rows = db.prepare(`SELECT i.id FROM invoices i
    JOIN stores s ON s.id=i.store_id JOIN companies c ON c.id=s.company_id
    JOIN invoice_handoffs h ON h.invoice_id=i.id AND h.state='ready'
    LEFT JOIN document_sync_queue q ON q.kind='invoice' AND q.document_id=i.id
    WHERE c.supabase_company_id=? COLLATE NOCASE AND i.status!='cancelled'
      AND (i.drive_file_id IS NULL OR q.state IS NULL OR q.state!='ready')`).all(companyExternalId) as Array<{id:number}>;
  for (const row of rows) {
    assertCurrent();
    const result = await upload(row.id);
    assertCurrent();
    if (!result.success) throw Error(result.error || 'PDF-ul facturii normale nu a putut fi pregătit pentru portal.');
  }
}

function normalInvoiceTombstones(db: Database.Database, companyId: number, retained: Set<string>) {
  const ids = new Set<string>();
  for (const row of db.prepare(`
    SELECT CAST(i.id AS TEXT) AS id
    FROM invoices i JOIN stores s ON s.id=i.store_id
    WHERE s.company_id=?
  `).all(companyId) as Array<{ id: string }>) ids.add(row.id);
  for (const row of db.prepare('SELECT invoice_id AS id FROM billing_publication_deleted WHERE company_id=?').all(companyId) as Array<{ id: string }>) ids.add(row.id);
  return [...ids].filter(id => !retained.has(id)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

export function prepareProtectedBillingDeliveries(
  db: Database.Database,
  vault: ProtectedRegistryVault,
  documentFileIds: ReadonlyMap<string, string> = new Map(),
): ProtectedBillingDelivery[] {
  if (vault.mode !== 'live') return [];
  return prepareDeliveries(db, vault, documentFileIds, publicationIndex(vault), vault.assignments);
}

function validateDestination(db: Database.Database, companyId: string, invoices: readonly ProtectedInvoice[]) {
  const companies = db.prepare('SELECT id FROM companies WHERE supabase_company_id=? COLLATE NOCASE').all(companyId) as Array<{ id: number }>;
  if (companies.length !== 1) throw new Error('Compania registrului separat nu are o asociere VR Baker unică.');
  const localCompanyId = companies[0].id;
  const verified = new Set<string>();
  for (const invoice of invoices) {
    if (invoice.testDocument || invoice.transfer?.state === 'committed') continue;
    if (!invoice.storeExternalId || !UUID.test(invoice.storeExternalId)) throw new Error('O factură din registrul separat nu are magazin VR Baker valid.');
    const key = invoice.storeExternalId.toLowerCase();
    if (verified.has(key)) continue;
    const store = db.prepare('SELECT COUNT(*) AS count FROM stores WHERE company_id=? AND supabase_store_id=? COLLATE NOCASE').get(localCompanyId, invoice.storeExternalId) as { count: number };
    if (store.count !== 1) throw new Error('Magazinul unei facturi din registrul separat nu mai este asociat companiei în VR Baker.');
    verified.add(key);
  }
  return localCompanyId;
}

function prepareDeliveries(
  db: Database.Database, vault: ProtectedRegistryVault, documentFileIds: ReadonlyMap<string, string>,
  index: ReturnType<typeof publicationIndex>, assignments: ProtectedRegistryVault['assignments'],
): ProtectedBillingDelivery[] {
  const identity = db.prepare('SELECT source_id FROM billing_publication_identity WHERE id=1').get() as { source_id: string } | undefined;
  if (!identity || !UUID.test(identity.source_id)) throw new Error('Identitatea Writer pentru publicare este invalidă.');
  const revision = protectedBillingRevision(vault);
  const deliveries: ProtectedBillingDelivery[] = [];

  for (const assignment of [...assignments].sort((a, b) => a.companyKey.localeCompare(b.companyKey))) {
    const companyExternalId = externalCompanyId(assignment.companyKey);
    if (!companyExternalId) continue; // A local-only company has no client account in VR Baker.
    const companyInvoices = index.invoices.get(assignment.companyKey) ?? [];
    const localCompanyId = validateDestination(db, companyExternalId, companyInvoices);
    const invoices = companyInvoices
      .filter((invoice) => !invoice.testDocument && invoice.transfer?.state !== 'committed')
      .sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.reference.localeCompare(b.reference, 'en', { numeric: true }))
      .map((invoice) => {
        const total = moneyInPence(invoice.totalAmount);
        const paid = moneyInPence(invoice.paidAmount);
        const credited = moneyInPence(invoice.creditedAmount);
        const applied = moneyInPence(index.applied.get(invoice.id) ?? 0);
        if (paid > total || credited > total || applied > total) throw new Error('Decontarea unei facturi din registrul separat este invalidă.');
        const cancelled = invoice.status === 'cancelled';
        const documentFileId = cancelled ? null : documentFileIds.get(invoice.id) || null;
        if (documentFileId && !DRIVE_FILE_ID.test(documentFileId)) throw new Error('Identitatea PDF-ului pentru portal este invalidă.');
        return {
          id: protectedBillingInvoiceId(invoice),
          store_id: invoice.storeExternalId,
          number: invoice.reference,
          date: invoice.invoiceDate,
          ...invoicePaymentTerms(invoice.invoiceDate,invoice.periodStart,invoice.periodEnd,invoice.sourceOrderIds.length>0),
          total,
          paid,
          credited,
          applied_credit: applied,
          outstanding: cancelled ? 0 : Math.max(0, total - paid - credited - applied),
          cancelled,
          // The portal copy lives in the existing client-download tree. The
          // authoritative PDF under Duplicat remains untouched and private.
          drive_file_id: documentFileId,
        };
      });
    const normal = handoffInvoices(db,localCompanyId);
    // Do not publish half of an operation while SQLite still holds a prepared target.
    const transferred = companyInvoices.filter(row => row.transfer?.state === 'committed');
    const targets = new Set(normal.map(row => Number(row.id)));
    if (transferred.some(row => !targets.has(row.transfer!.target?.invoiceId ?? NaN))) throw Error('Transferul facturii așteaptă finalizarea locală.');
    const localRevision = normal.length ? (db.prepare('SELECT revision FROM billing_publication_queue WHERE company_id=?').get(localCompanyId) as {revision:number}).revision : 0;
    let mergedRevision = revision;
    if (normal.length) {
      const previous = db.prepare('SELECT * FROM billing_merged_revisions WHERE company_id=?').get(localCompanyId) as {vault_revision:number;normal_revision:number;revision:number}|undefined;
      mergedRevision = previous?.vault_revision===revision && previous.normal_revision===localRevision ? previous.revision : Math.max(revision,localRevision,(previous?.revision || 0)+1);
      if (!Number.isSafeInteger(mergedRevision)) throw Error('Versiunea publicării este invalidă.');
      db.prepare('INSERT INTO billing_merged_revisions VALUES(?,?,?,?) ON CONFLICT(company_id) DO UPDATE SET vault_revision=excluded.vault_revision,normal_revision=excluded.normal_revision,revision=excluded.revision').run(localCompanyId,revision,localRevision,mergedRevision);
    }
    const normalCredit = normal.length ? Number((db.prepare('SELECT COALESCE(SUM(balance),0) AS amount FROM company_issuer_credits WHERE company_id=?').get(localCompanyId) as {amount:number}).amount) : 0;
    const credit = moneyInPence(normalCredit + (index.credit.get(assignment.companyKey) ?? 0));
    deliveries.push({
      source_id: identity.source_id,
      company_id: companyExternalId,
      revision: mergedRevision,
      credit,
      invoices: [...invoices, ...normal],
      deleted: [...normalInvoiceTombstones(db, localCompanyId, new Set(normal.map(row => row.id))),
        ...transferred.map(protectedBillingInvoiceId)],
    });
  }
  return deliveries;
}

export async function publishProtectedBillingVault(
  db: Database.Database,
  vault: ProtectedRegistryVault,
  client: BillingPublicationClient,
  documentFileIds: ReadonlyMap<string, string> = new Map(),
  options: ProtectedPublicationOptions = {},
) {
  if (vault.mode !== 'live') return { published: 0, skipped: true };
  const index = publicationIndex(vault);
  const deliveries = prepareDeliveries(db, vault, documentFileIds, index, vault.assignments);
  const assigned = new Map<string, ProtectedRegistryVault['assignments'][number]>();
  for (const assignment of vault.assignments) {
    const id = externalCompanyId(assignment.companyKey);
    if (!id) continue;
    if (assigned.has(id)) throw Error('Compania registrului separat nu are o asociere VR Baker unică.');
    assigned.set(id, assignment);
  }
  if (!deliveries.length) return { published: 0, skipped: true };
  options.assertCurrent?.();
  const control = await client.request<{ sync_enabled: boolean; protocol_version?: number }>('billing.status');
  if (!control.sync_enabled) return { published: 0, skipped: true };
  if (control.protocol_version !== 2) throw new Error('Platforma necesită actualizarea protocolului financiar.');
  deliveries.sort((a,b) => Number(options.priorityCompanyIds?.has(b.company_id)) - Number(options.priorityCompanyIds?.has(a.company_id))
    || (options.lastPublished?.get(a.company_id) || 0) - (options.lastPublished?.get(b.company_id) || 0));
  let published = 0;
  for (let data of deliveries) {
    // Finish a company's atomic commit before yielding to a newer vault.
    if (options.shouldContinue && !options.shouldContinue()) return { published, skipped: true };
    if (options.prepareDocuments) {
      const assignment = assigned.get(data.company_id)!;
      options.assertCurrent?.();
      const companyInvoices = index.invoices.get(assignment.companyKey) ?? [];
      // The status request or another company's upload may have yielded to a remapping.
      validateDestination(db, data.company_id, companyInvoices);
      const ids = await options.prepareDocuments(data.company_id, companyInvoices);
      if (options.shouldContinue && !options.shouldContinue()) return { published, skipped: true };
      options.assertCurrent?.();
      [data] = prepareDeliveries(db, vault, ids, index, [assignment]);
      if (data.invoices.some(row => !row.cancelled && !row.drive_file_id)) throw new Error('PDF-ul destinat portalului nu este confirmat.');
    }
    if (options.shouldContinue && !options.shouldContinue()) return { published, skipped: true };
    options.assertCurrent?.();
    // Compare only the final, document-verified snapshot. A revision alone is
    // insufficient when normal invoices, tombstones or PDF identities changed.
    if (options.receipts?.has(data)) continue;
    const parts = Math.max(1, Math.ceil(Math.max(data.invoices.length, data.deleted.length) / 50));
    for (let part = 0; part < parts; part++) {
      options.assertCurrent?.();
      await client.request('billing.stage', {
        ...data,
        invoices: data.invoices.slice(part * 50, (part + 1) * 50),
        deleted: data.deleted.slice(part * 50, (part + 1) * 50),
        part,
        parts,
      }, `${data.source_id}:protected:${data.company_id}:${data.revision}:part:${part}`);
    }
    options.assertCurrent?.();
    const committed = await client.request('billing.commit', {
      source_id: data.source_id,
      company_id: data.company_id,
      revision: data.revision,
    }, `${data.source_id}:protected:${data.company_id}:${data.revision}:commit`);
    options.assertCurrent?.();
    if (options.receipts && committed !== true) throw Error('Platforma nu a confirmat publicarea financiară.');
    // A merged acknowledgement also drains the corresponding normal revision.
    // Later normal changes remain queued; never acknowledge a newer snapshot.
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='billing_merged_revisions'").get()) {
      const merged = db.prepare(`SELECT m.company_id,m.normal_revision FROM billing_merged_revisions m
        JOIN companies c ON c.id=m.company_id WHERE c.supabase_company_id=? COLLATE NOCASE AND m.revision=?`).get(data.company_id,data.revision) as {company_id:number;normal_revision:number}|undefined;
      if (merged) db.transaction(() => {
        db.prepare('UPDATE billing_publication_queue SET published_revision=MAX(published_revision,?),last_error=NULL,attempts=0,retry_at=0 WHERE company_id=?').run(merged.normal_revision,merged.company_id);
        db.prepare('DELETE FROM billing_publication_delivery WHERE company_id=? AND revision<=?').run(merged.company_id,merged.normal_revision);
      })();
    }
    options.receipts?.confirm(data);
    options.onPublished?.(data.company_id);
    published++;
  }
  return { published, skipped: false };
}

export function queueNormalPublicationAfterProtected(db: Database.Database, vault: ProtectedRegistryVault, companyKey: string) {
  const companyExternalId = externalCompanyId(companyKey);
  if (!companyExternalId) return;
  const company = db.prepare('SELECT id FROM companies WHERE supabase_company_id=? COLLATE NOCASE').get(companyExternalId) as { id: number } | undefined;
  if (!company) return;
  const insertDeleted = db.prepare('INSERT OR IGNORE INTO billing_publication_deleted(company_id,invoice_id) VALUES(?,?)');
  for (const invoice of vault.invoices.filter((row) => row.companyKey === companyKey && !row.testDocument)) {
    insertDeleted.run(company.id, protectedBillingInvoiceId(invoice));
  }
  const merged = db.prepare("SELECT 1 FROM sqlite_master WHERE name='billing_merged_revisions'").get()
    ? db.prepare('SELECT revision FROM billing_merged_revisions WHERE company_id=?').get(company.id) as {revision:number}|undefined : undefined;
  const nextRevision = Math.max(protectedBillingRevision(vault),merged?.revision || 0) + 1;
  db.prepare(`
    UPDATE billing_publication_queue
    SET revision=MAX(revision,?), retry_at=0, last_error=NULL
    WHERE company_id=?
  `).run(nextRevision, company.id);
}
