import { resolveVrBakerEntities } from '../../integrations/vrBakerEntities';
import { db } from '../db';
import { readRevision } from '../readRevision.ts';
import { readInvoicePaymentTerms, readInvoiceTermsBatch } from '../invoicePaymentTerms';
import { assertNormalBillingVisibilityReady, normalBillingReadDatabase } from '../normalBillingVisibility';
const normalRead = (companyId?: number) => normalBillingReadDatabase(db, companyId);
const lookupRead = () => normalBillingReadDatabase(db, undefined, 'lookup');
// The owner lookup narrows the projection. It never authorizes a document:
// all data, including existence and status, still goes through normalRead.
function documentReader(kind: 'invoices' | 'credit_notes', id: number) {
  assertNormalBillingVisibilityReady(db);
  const owner = db.prepare(kind === 'invoices'
    ? 'SELECT s.company_id FROM invoices i JOIN stores s ON s.id=i.store_id WHERE i.id=?'
    : 'SELECT company_id FROM credit_notes WHERE id=?').get(id) as { company_id: number } | undefined;
  return normalRead(owner?.company_id);
}

function assertVisible(table: 'companies' | 'stores' | 'clients' | 'invoices' | 'invoice_items' | 'payments' | 'credit_notes' | 'invoice_credit_applications', id: number) {
  requirePositiveInteger(id, 'Înregistrarea');
  const reader = table === 'invoices' || table === 'credit_notes' ? documentReader(table, id)
    : table === 'companies' ? normalRead(id) : lookupRead();
  if (!reader.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(id)) throw Error('Înregistrarea nu este disponibilă în facturarea normală.');
}

// One visibility check for the entire selection, before the first write. Keep
// the original input intact so transaction-level duplicate checks still run.
function assertSelectionVisible(table: 'stores' | 'invoice_items', input: number[]) {
  const ids = new Set(input.map(id => requirePositiveInteger(id, 'Înregistrarea')));
  if (!ids.size) return;
  const count = lookupRead().prepare(`SELECT count(*) FROM ${table}
    WHERE id IN (SELECT value FROM json_each(?))`).pluck().get(JSON.stringify([...ids]));
  if (count !== ids.size) throw Error('Înregistrarea nu este disponibilă în facturarea normală.');
}

import type { InvoiceIssuerChangeInput, InvoiceIssuerChangeOptions } from '../../../src/shared/invoiceIssuerChange.ts';
import type { SalesIssuer } from '../../../src/shared/salesDayBook.ts';
import { customerDebtReport, salesDayBook, outstandingReport, paymentRevisionJoin, paymentReport, statementReport, weeklyBillingStats } from '../billingReports.ts';
import {
  createInvoiceBatchTransaction,
  changeInvoiceIssuerTransaction,
  invoiceIssuerChangeBlock,
  createManualInvoiceTransaction,
  recordCompanyPaymentTransaction,
  updateInvoiceTransaction,
  createWeeklyInvoiceBatchTransaction,
  cancelInvoiceTransaction,
  deleteInvoiceForTestingTransaction,
  getBillingTestMode as readBillingTestMode,
  reissueCancelledWeeklyInvoiceTransaction,
  setBillingTestModeTransaction,
  updatePaymentTransaction,
  deletePaymentTransaction,
  type WeeklyInvoiceInput,
  type WeeklyInvoiceBatchAuditContext,
  type CompanyPaymentInput,
  type InvoiceOrderInput,
  type ManualInvoiceInput,
  type UpdatePaymentInput,
  type DeletePaymentInput,
} from './billingTransactions';
import {
  assignCompanyIssuer as assignCompanyIssuerTransaction,
  getBillingIssuers as readBillingIssuers,
  invoiceSettingsFromIdentity,
  isIssuerReady,
  updateBillingIssuer as updateBillingIssuerTransaction,
  type UpdateBillingIssuerInput,
} from '../billingIssuers';
import type { VrBakerCompany, VrBakerProduct, VrBakerStore } from '../../integrations/vrBakerApiClient';
import {
  applyCompanyCreditTransaction, transferCompanyCredit,
  cancelCreditNoteTransaction,
  createCreditNoteTransaction,
  getCompanyCreditLedger,
  getCreditNote,
  getCreditNoteDraft,
  getCreditNotes,
  getInvoiceFinancials,
  getInvoiceFinancialsBatch,
  reverseCreditApplicationTransaction,
  type ApplyCompanyCreditInput,
  type CreateCreditNoteInput,
} from '../creditNotes';
import { requirePositiveInteger } from '../businessValidation';
import { assertEntitySyncSafe, reconcileEntityPresence, flagPossibleCompanyDuplicates } from '../entitySync';
import { retiredLegacyCompanyIds } from '../legacyEntityRepair';

// Settings
export function getAppSetting(key: string): string | null {
  const result = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as any;
  return result ? result.value : null;
}

export function setAppSetting(key: string, value: string) {
  db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(key, value);
}

export function deleteAppSetting(key: string) {
  db.prepare('DELETE FROM app_settings WHERE key = ?').run(key);
}

export function getCustomerDebt(code: SalesIssuer, from: string, to: string) {
  return db.transaction(() => customerDebtReport(normalRead(), code, from, to))();
}

export function getSalesDayBook(code: SalesIssuer, from: string, to: string) {
  return salesDayBook(normalRead(), code, from, to);
}

export function getBillingIssuers() {
  return readBillingIssuers(db);
}

export function updateBillingIssuer(data: UpdateBillingIssuerInput) {
  return updateBillingIssuerTransaction(db, data);
}

export function assignCompanyIssuer(companyId: number, issuerId: number | null) {
  assertVisible('companies', companyId);
  return assignCompanyIssuerTransaction(db, companyId, issuerId);
}

// Clients
export function getClients() {
  return normalRead().prepare('SELECT * FROM clients WHERE COALESCE(is_one_off, 0) = 0 ORDER BY name').all();
}

export function createClient(name: string, supabaseClientId: string | null) {
  const stmt = db.prepare('INSERT INTO clients (name, supabase_client_id) VALUES (?, ?)');
  const info = stmt.run(name, supabaseClientId);
  return info.lastInsertRowid;
}

export function updateClient(id: number, name: string, supabaseClientId: string | null, isActive: boolean) {
  assertVisible('clients', id);
  const stmt = db.prepare('UPDATE clients SET name = ?, supabase_client_id = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
  stmt.run(name, supabaseClientId, isActive ? 1 : 0, id);
}

// Companies
export function getCompaniesByClientId(clientId: number) {
  return normalRead().prepare('SELECT * FROM companies WHERE client_id = ? AND COALESCE(is_one_off, 0) = 0 ORDER BY name').all(clientId);
}

export function createCompany(
  clientId: number,
  name: string,
  cui: string | null,
  regCom: string | null,
  address: string | null,
  bankAccount: string | null,
  bankName: string | null
) {
  const stmt = db.prepare(`
    INSERT INTO companies (client_id, name, cui, reg_com, address, bank_account, bank_name, issuer_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT id FROM billing_issuers WHERE is_default = 1))
  `);
  const info = stmt.run(clientId, name, cui, regCom, address, bankAccount, bankName);
  return info.lastInsertRowid;
}

export function updateCompany(
  id: number,
  name: string,
  cui: string | null,
  regCom: string | null,
  address: string | null,
  bankAccount: string | null,
  bankName: string | null,
  isActive: boolean
) {
  assertVisible('companies', id);
  const stmt = db.prepare(`
    UPDATE companies 
    SET name = ?, cui = ?, reg_com = ?, address = ?, bank_account = ?, bank_name = ?, is_active = ?
    WHERE id = ?
  `);
  stmt.run(name, cui, regCom, address, bankAccount, bankName, isActive ? 1 : 0, id);
}

// Stores
export function getStoresByCompanyId(companyId: number) {
  return normalRead(companyId).prepare('SELECT * FROM stores WHERE company_id = ? AND COALESCE(is_one_off, 0) = 0 ORDER BY name').all(companyId);
}

export function createStore(companyId: number, name: string, address: string | null, supabaseStoreId: string | null) {
  assertVisible('companies', companyId);
  const stmt = db.prepare(`
    INSERT INTO stores (company_id, name, address, supabase_store_id)
    VALUES (?, ?, ?, ?)
  `);
  const info = stmt.run(companyId, name, address, supabaseStoreId);
  return info.lastInsertRowid;
}

export function updateStore(id: number, name: string, address: string | null, supabaseStoreId: string | null, isActive: boolean) {
  assertVisible('stores', id);
  const stmt = db.prepare(`
    UPDATE stores
    SET name = ?, address = ?, supabase_store_id = ?, is_active = ?
    WHERE id = ?
  `);
  stmt.run(name, address, supabaseStoreId, isActive ? 1 : 0, id);
}

export function upsertClientFromSupabase(clientData: { id: string, name: string }) {
  const localClient = db.prepare('SELECT id FROM clients WHERE supabase_client_id = ? COLLATE NOCASE').get(clientData.id) as any;

  if (localClient) {
    db.prepare(`
      UPDATE clients 
      SET name = ?, supabase_client_id = ?, updated_at = CURRENT_TIMESTAMP 
      WHERE id = ?
    `).run(clientData.name, clientData.id, localClient.id);
    return localClient.id as number;
  } else {
    const info = db.prepare(`
      INSERT INTO clients (name, supabase_client_id)
      VALUES (?, ?)
    `).run(clientData.name, clientData.id);
    return info.lastInsertRowid as number;
  }
}

export function upsertCompanyFromSupabase(companyData: { id: string, name: string, registration_number?: string, vat_number?: string, address?: string, cui?: string, reg_com?: string, client_id?: string }, localClientId?: number) {
  let localCompany = db.prepare('SELECT id FROM companies WHERE supabase_company_id = ? COLLATE NOCASE').get(companyData.id) as any;
  
  const cuiVal = companyData.vat_number || companyData.cui || null;
  const regComVal = companyData.registration_number || companyData.reg_com || null;

  if (localCompany) {
    db.prepare(`
      UPDATE companies 
      SET name = ?, cui = ?, reg_com = ?, address = ?, supabase_company_id = ? 
      WHERE id = ?
    `).run(
      companyData.name, 
      cuiVal, 
      regComVal, 
      companyData.address || null, 
      companyData.id,
      localCompany.id
    );
    return localCompany.id as number;
  } else {
    // Înregistrare companie nouă
    let client = localClientId ? { id: localClientId } : db.prepare('SELECT id FROM clients ORDER BY id LIMIT 1').get() as any;
    if (!client) {
      const info = db.prepare('INSERT INTO clients (name) VALUES (?)').run('Client Implicit');
      client = { id: info.lastInsertRowid };
    }
    
    const info = db.prepare(`
      INSERT INTO companies (client_id, name, cui, reg_com, address, supabase_company_id, issuer_id)
      VALUES (?, ?, ?, ?, ?, ?, (SELECT id FROM billing_issuers WHERE is_default = 1))
    `).run(
      client.id,
      companyData.name,
      cuiVal,
      regComVal,
      companyData.address || null,
      companyData.id
    );
    return info.lastInsertRowid as number;
  }
}

export function upsertStoreFromSupabase(storeData: { id: string, name: string, address?: string, postcode?: string, client_company_id: string }, localCompanyId?: number) {
  let localStore = db.prepare('SELECT id, company_id FROM stores WHERE supabase_store_id = ? COLLATE NOCASE').get(storeData.id) as any;

  let companyId = localCompanyId;
  if (!companyId && storeData.client_company_id) {
    const company = db.prepare('SELECT id FROM companies WHERE supabase_company_id = ?').get(storeData.client_company_id) as any;
    if (company) {
      companyId = company.id;
    }
  }

  if (!companyId && localStore) {
    companyId = localStore.company_id;
  }

  if (!companyId) {
    let unassignedComp = db.prepare("SELECT id FROM companies WHERE supabase_company_id = 'unassigned_company'").get() as any;
    if (!unassignedComp) {
      const info = db.prepare("INSERT INTO companies (client_id, name, supabase_company_id, issuer_id) VALUES (1, 'Magazine Neasociate', 'unassigned_company', (SELECT id FROM billing_issuers WHERE is_default = 1))").run();
      unassignedComp = { id: info.lastInsertRowid };
    }
    companyId = unassignedComp.id;
  }

  if (localStore) {
    db.prepare(`
      UPDATE stores 
      SET name = ?, address = ?, postcode = ?, company_id = ?, supabase_store_id = ?
      WHERE id = ?
    `).run(storeData.name, storeData.address || null, storeData.postcode || null, companyId, storeData.id, localStore.id);
    return localStore.id as number;
  } else {
    const info = db.prepare(`
      INSERT INTO stores (company_id, name, address, postcode, supabase_store_id)
      VALUES (?, ?, ?, ?, ?)
    `).run(companyId, storeData.name, storeData.address || null, storeData.postcode || null, storeData.id);
    return info.lastInsertRowid as number;
  }
}

// Reuse only numbers already calculated for the normal client list. Never cache
// visibility decisions, invoice details, or the routing/assignment list.
let listAmounts: { revision: string; amounts: ReturnType<typeof getInvoiceFinancialsBatch> } | undefined;
export function getAllCompaniesAndStores() {
  listAmounts = undefined;
  const revision = readRevision(db);
  return companiesAndStores(normalRead(), amounts => {
    if (!db.inTransaction && amounts.size <= 50000 && readRevision(db) === revision) {
      listAmounts = { revision, amounts };
    }
  });
}

/** Main-process only: required for protected assignment management and routing. */
export function getAllCompaniesAndStoresForRouting() {
  return companiesAndStores(db);
}

// The protected client picker calculates its balances from the unlocked vault.
// Never load the normal ledger for this directory or expose it through normal IPC.
export function getProtectedCompanyDirectory() {
  return companyDirectory(db);
}

function companyDirectory(db: typeof import('../db').db) {
  const companies = db.prepare(`
    SELECT c.*, bi.legal_name AS issuer_name, bi.code AS issuer_code, bi.color AS issuer_color,
           bi.is_default AS issuer_is_default
    FROM companies c LEFT JOIN billing_issuers bi ON bi.id = c.issuer_id
    WHERE COALESCE(c.is_one_off, 0) = 0
    ORDER BY c.name
  `).all() as any[];
  const stores = db.prepare('SELECT * FROM stores WHERE COALESCE(is_one_off, 0) = 0 ORDER BY name').all() as any[];

  const retired = retiredLegacyCompanyIds(db);
  const storesByCompany = new Map<number, any[]>();
  for (const store of stores) { const list=storesByCompany.get(store.company_id)||[]; list.push(store); storesByCompany.set(store.company_id,list); }
  return flagPossibleCompanyDuplicates(companies.filter(c => !retired.has(c.id)))
    .map(company => ({ ...company, stores: storesByCompany.get(company.id) ?? [] }));
}

function companiesAndStores(db: typeof import('../db').db,
  onAmounts?: (amounts: ReturnType<typeof getInvoiceFinancialsBatch>) => void) {
  const companies = companyDirectory(db);
  // Credits can only reduce the amount due. Fully paid invoices cannot
  // contribute to the list totals, even when they have historical credits.
  const open = db.prepare("SELECT i.id,s.company_id FROM invoices i JOIN stores s ON s.id=i.store_id WHERE i.status!='cancelled' AND i.total_amount>COALESCE(i.paid_amount,0) AND COALESCE(s.is_one_off,0)=0").all() as {id:number;company_id:number}[];
  const financials = getInvoiceFinancialsBatch(db, open.map(row=>row.id));
  onAmounts?.(financials);
  const totals = new Map<number,{count:number;amount:number}>();
  for(const row of open) { const amount=financials.get(row.id)!.outstanding; if(amount<=0.005)continue; const total=totals.get(row.company_id)||{count:0,amount:0};total.count++;total.amount+=amount;totals.set(row.company_id,total); }
  const creditsByCompany = new Map<number,any[]>();
  const credits=db.prepare(`SELECT cic.company_id,cic.issuer_id,cic.balance,bi.legal_name AS issuer_name,bi.code AS issuer_code,bi.color AS issuer_color FROM company_issuer_credits cic JOIN billing_issuers bi ON bi.id=cic.issuer_id ORDER BY bi.is_default DESC,bi.legal_name`).all() as any[];
  for(const {company_id,...credit} of credits){const list=creditsByCompany.get(company_id)||[];list.push(credit);creditsByCompany.set(company_id,list);}
  return companies.map(c => {
    const unpaidInvoicesCount = totals.get(c.id)?.count||0;
    const unpaidTotal = totals.get(c.id)?.amount||0;

    return {
      ...c,
      credit_balance: c.credit_balance || 0,
      issuerCredits: creditsByCompany.get(c.id)||[],
      unpaidInvoicesCount,
      unpaidTotal
    };
  });
}

function currentListAmounts() {
  if (listAmounts && (db.inTransaction || readRevision(db) !== listAmounts.revision)) listAmounts = undefined;
  return listAmounts?.amounts;
}

export function getCompanyProfileDetails(companyId: number) {
  requirePositiveInteger(companyId, 'Compania');
  const db = normalRead(companyId);
  const company = db.prepare(`
    SELECT c.*, bi.legal_name AS issuer_name, bi.code AS issuer_code, bi.color AS issuer_color
    FROM companies c LEFT JOIN billing_issuers bi ON bi.id = c.issuer_id WHERE c.id = ?
  `).get(companyId) as any;
  if (!company) return null;

  const stores = db.prepare('SELECT * FROM stores WHERE company_id = ? ORDER BY name').all(companyId) as any[];
  const storeIds = stores.map(s => s.id);

  let invoices: any[] = [];
  if (storeIds.length > 0) {
    const placeholders = storeIds.map(() => '?').join(',');
    invoices = db.prepare(`
      SELECT i.id, i.store_id, i.invoice_number, i.invoice_date, i.status,
             i.total_amount, i.paid_amount, s.name AS store_name,
             (SELECT old.invoice_number FROM invoice_replacements r JOIN invoices old ON old.id = r.cancelled_invoice_id WHERE r.replacement_invoice_id = i.id) AS replaces_reference,
             (SELECT new.invoice_number FROM invoice_replacements r JOIN invoices new ON new.id = r.replacement_invoice_id WHERE r.cancelled_invoice_id = i.id) AS replacement_reference,
             ii.issuer_id, bi.legal_name AS issuer_name
      FROM invoices i
      JOIN stores s ON i.store_id = s.id
      LEFT JOIN invoice_identities ii ON ii.invoice_id = i.id
      LEFT JOIN billing_issuers bi ON bi.id = ii.issuer_id
      WHERE i.store_id IN (${placeholders})
      ORDER BY i.invoice_date DESC, i.id DESC
    `).all(...storeIds) as any[];

    const cached = currentListAmounts();
    const missing = invoices.filter(inv => !cached?.has(inv.id)).map(inv => inv.id);
    const financialsById = getInvoiceFinancialsBatch(db, missing);
    // The editor and PDF actions fetch the complete, current invoice by ID.
    invoices = invoices.map(inv => ({ ...inv, ...(cached?.get(inv.id) ?? financialsById.get(inv.id)!) }));
  }

  const payments = db.prepare(`
    SELECT p.*, i.invoice_number, bi.legal_name AS issuer_name, bi.code AS issuer_code,
           COALESCE(revisions.revision, 0) AS edit_revision
    FROM payments p
    ${paymentRevisionJoin}
    LEFT JOIN invoices i ON p.invoice_id = i.id
    LEFT JOIN billing_issuers bi ON bi.id = p.issuer_id
    WHERE p.company_id = ?
    ORDER BY p.payment_date DESC, p.id DESC
  `).all(companyId) as any[];

  const activeInvoices = invoices.filter((inv) => inv.status !== 'cancelled');
  const totalInvoiced = activeInvoices.reduce((acc, inv) => acc + (inv.grossAmount || 0), 0);
  const totalCredited = activeInvoices.reduce((acc, inv) => acc + (inv.creditedAmount || 0), 0);
  const totalNet = activeInvoices.reduce((acc, inv) => acc + (inv.netAmount || 0), 0);
  const totalPaid = activeInvoices.reduce((acc, inv) => acc + (inv.cashPaid || 0), 0);
  const totalCreditApplied = activeInvoices.reduce((acc, inv) => acc + (inv.appliedCredit || 0), 0);
  const unpaidInvoices = activeInvoices.filter(inv => inv.outstanding > 0.005);
  const totalUnpaid = unpaidInvoices.reduce((acc, inv) => acc + (inv.outstanding || 0), 0);

  return {
    company: {
      ...company,
      credit_balance: company.credit_balance || 0
    },
    issuerCredits: db.prepare(`
      SELECT cic.issuer_id, cic.balance, bi.legal_name AS issuer_name, bi.code AS issuer_code, bi.color AS issuer_color
      FROM company_issuer_credits cic JOIN billing_issuers bi ON bi.id = cic.issuer_id
      WHERE cic.company_id = ? ORDER BY bi.is_default DESC, bi.legal_name
    `).all(companyId),
    issuers: getBillingIssuers(),
    stores,
    invoices,
    unpaidInvoices,
    payments,
    creditLedger: getCompanyCreditLedger(db, companyId),
    stats: {
      totalInvoiced,
      totalCredited,
      totalNet,
      totalPaid,
      totalCreditApplied,
      totalUnpaid,
      creditBalance: company.credit_balance || 0
    }
  };
}

export function recordCompanyPayment(data: CompanyPaymentInput) {
  assertVisible('companies', data.companyId);
  return recordCompanyPaymentTransaction(db, data);
}

export function updatePayment(data: UpdatePaymentInput) {
  assertVisible('payments', data.id);
  return updatePaymentTransaction(db, data);
}

export function deletePayment(data: DeletePaymentInput) {
  const visible = lookupRead().prepare('SELECT 1 FROM payments WHERE id=?').get(data.id) ||
    lookupRead().prepare(`SELECT 1 FROM billing_audit_events a JOIN companies c ON c.id=a.company_id
      WHERE a.event_type='payment_deleted' AND json_extract(a.details, '$.operationId')=?
        AND json_extract(a.details, '$.paymentId')=? LIMIT 1`).get(data.operationId, data.id);
  if (!visible) throw Error('Încasarea nu este disponibilă în facturarea normală.');
  return deletePaymentTransaction(db, data);
}

export function createInvoiceBatchFromSync(orders: InvoiceOrderInput[], invoiceDate: string) {
  assertSelectionVisible('stores', orders.map(order => order.storeId));
  return createInvoiceBatchTransaction(db, orders, invoiceDate);
}

export function createManualInvoice(data: ManualInvoiceInput) {
  if (!data.oneOffCustomer) assertVisible('stores', data.storeId!);
  return createManualInvoiceTransaction(db, data);
}

export function getStoreBySupabaseId(supabaseStoreId: string) {
  const store = db.prepare('SELECT id FROM stores WHERE supabase_store_id = ?').get(supabaseStoreId) as any;
  return store ? store.id : null;
}

// Invoices
const invoiceSelect = `
    SELECT i.*,
           (SELECT replacement_invoice_id FROM invoice_replacements WHERE cancelled_invoice_id = i.id) AS replaced_by_invoice_id,
           (SELECT old.invoice_number FROM invoice_replacements r JOIN invoices old ON old.id = r.cancelled_invoice_id WHERE r.replacement_invoice_id = i.id) AS replaces_reference,
           (SELECT new.invoice_number FROM invoice_replacements r JOIN invoices new ON new.id = r.replacement_invoice_id WHERE r.cancelled_invoice_id = i.id) AS replacement_reference,
           ii.issuer_id, ii.series AS invoice_series, ii.sequence_number AS invoice_sequence,
           ii.reference AS invoice_reference, ii.issuer_snapshot_json,
           bi.legal_name AS issuer_name, bi.code AS issuer_code, bi.color AS issuer_color,
           EXISTS(WITH RECURSIVE lineage(id) AS (
             SELECT i.id UNION ALL SELECT r.cancelled_invoice_id FROM invoice_replacements r JOIN lineage l ON r.replacement_invoice_id = l.id
           ) SELECT 1 FROM invoice_import_batches ib JOIN lineage l ON l.id = ib.invoice_id) AS is_imported,
           s.name as store_name, s.address as store_address, s.postcode as store_postcode, s.phone as store_phone,
           c.id as company_id, c.name as company_name, c.cui as company_cui, c.reg_com as company_reg_com, c.address as company_address, c.phone as company_phone, c.bank_account as company_bank_account, c.bank_name as company_bank_name,
           cl.name as client_name
    FROM invoices i
    JOIN stores s ON i.store_id = s.id
    JOIN companies c ON s.company_id = c.id
    JOIN clients cl ON c.client_id = cl.id
    LEFT JOIN invoice_identities ii ON ii.invoice_id = i.id
    LEFT JOIN billing_issuers bi ON bi.id = ii.issuer_id
  `;

export function getInvoiceIssuerChangeOptions(invoiceId: number): InvoiceIssuerChangeOptions {
  requirePositiveInteger(invoiceId, 'Factura');
  const source = getInvoiceById(invoiceId);
  return {
    reference: source.invoice_reference || source.invoice_number,
    issuerName: source.issuer_name,
    blockedReason: invoiceIssuerChangeBlock(db, invoiceId),
    issuers: readBillingIssuers(db).filter((issuer) => issuer.id !== source.issuer_id && isIssuerReady(issuer) && ['goodness', 'vatra'].includes(issuer.code)
      && (source.vat_rate_percent !== 20 || (issuer.vat_registered === 1 && Boolean(issuer.vat_number))))
      .map((issuer) => ({ id: issuer.id, name: issuer.legal_name, series: issuer.invoice_series!, nextNumber: issuer.next_invoice_number })),
  };
}

export function changeInvoiceIssuer(input: InvoiceIssuerChangeInput) {
  assertVisible('invoices', input.invoiceId);
  const result = changeInvoiceIssuerTransaction(db, input);
  return { ...result, invoice: getInvoiceById(result.invoiceId) };
}

function invoiceItemsBatch(reader: typeof db, ids: number[]) {
  const result = new Map<number, any[]>();
  for (let offset=0; offset<ids.length; offset+=500) {
    const batch=ids.slice(offset,offset+500);
    const items=reader.prepare(`SELECT * FROM invoice_items WHERE invoice_id IN (${batch.map(()=>'?').join(',')})
      ORDER BY CASE WHEN product_order IS NULL THEN 1 ELSE 0 END,product_order,id`).all(...batch) as any[];
    for (const item of items) {
      const list=result.get(item.invoice_id) ?? [];
      list.push(item);
      result.set(item.invoice_id,list);
    }
  }
  return result;
}

// Only pass invoice rows selected by the normal-register projection. Follow
// replacements exactly as readInvoicePaymentTerms does for a single invoice.
function invoiceListDetails(rows: {id:number; invoice_date:string}[]) {
  const ids=rows.map(row=>row.id);
  const financials=getInvoiceFinancialsBatch(db,ids);
  const terms = readInvoiceTermsBatch(db, ids);
  return (row: {id:number; invoice_date:string}) => {
    const amounts=financials.get(row.id);
    if (!amounts) throw Error('Factura nu există.');
    return { ...terms(row), ...amounts };
  };
}

function hydrateInvoice(inv: any, items = invoiceItemsBatch(db,[inv.id]).get(inv.id) ?? [],
  details = { ...readInvoicePaymentTerms(db,inv.id,inv.invoice_date), ...getInvoiceFinancials(db,inv.id) }) {
  return {
    ...inv,
    ...details,
    issuer_settings: invoiceSettingsFromIdentity(inv),
    items: items.map(item => ({
      id: item.id,
      productName: item.product_name,
      name_ro: item.product_name_ro,
      variant_label: item.variant_label,
      unit: item.unit,
      quantity: item.quantity,
      unitPrice: item.unit_price,
      totalPrice: item.total_price,
      productOrder: item.product_order,
      externalProductId: item.external_product_id,
      finishedProductId: item.finished_product_id,
    })),
  };
}

export function getInvoiceById(invoiceIdInput: number) {
  const invoiceId = requirePositiveInteger(invoiceIdInput, 'Factura');
  const db = documentReader('invoices', invoiceId);
  const invoice = db.prepare(`${invoiceSelect} WHERE i.id = ?`).get(invoiceId) as any;
  if (!invoice) throw new Error('Factura nu există.');
  return { ...hydrateInvoice(invoice), accountOutstanding: invoice.issuer_id ? outstandingReport(db, invoice.company_id, invoice.issuer_id, invoice.store_id) : undefined };
}

export function getPaymentReport(from: string, to: string) { return paymentReport(lookupRead(), from, to); }
export function getStatement(companyId: number, issuerId: number, from: string, to: string) { return statementReport(normalRead(companyId), companyId, issuerId, from, to); }

const invoiceSearchConnections = new WeakSet<object>();

// Bounded list read: full document hydration remains exclusive to getInvoiceById.
export function getInvoicePage(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Filtre invalide.');
  if (!invoiceSearchConnections.has(db)) {
    db.function('invoice_search_lower', {deterministic:true}, value => typeof value === 'string' ? value.toLowerCase() : '');
    invoiceSearchConnections.add(db);
  }
  const { page = 1, search = '', status = 'all', startDate, endDate, issuerId } = input as Record<string, unknown>;
  if (!Number.isSafeInteger(page) || Number(page) < 1 || Number(page) > 1000000) throw Error('Pagina invalidă.');
  if (typeof search !== 'string' || search.length > 200) throw Error('Căutare invalidă.');
  if (typeof status !== 'string' || !['all','paid','partial','unpaid','cancelled','credited'].includes(status)) throw Error('Status invalid.');
  const dateValid = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v;
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (startDate !== undefined || endDate !== undefined) {
    if (!dateValid(startDate) || !dateValid(endDate) || startDate > endDate) throw Error('Perioadă invalidă.');
    where.push('i.invoice_date BETWEEN ? AND ?'); params.push(startDate, endDate);
  }
  if (issuerId !== undefined) {
    if (!Number.isSafeInteger(issuerId) || Number(issuerId) <= 0) throw Error('Emitent invalid.');
    where.push('ii.issuer_id = ?'); params.push(Number(issuerId));
  }
  if (status !== 'all') { where.push('i.status = ?'); params.push(status); }
  if (search.trim()) {
    where.push("(instr(invoice_search_lower(i.invoice_number),invoice_search_lower(?)) > 0 OR instr(invoice_search_lower(s.name),invoice_search_lower(?)) > 0 OR instr(invoice_search_lower(c.name),invoice_search_lower(?)) > 0 OR instr(invoice_search_lower(cl.name),invoice_search_lower(?)) > 0)");
    params.push(...Array(4).fill(search.trim()));
  }
  const connection = normalRead();
  const from = ` FROM invoices i JOIN stores s ON s.id=i.store_id JOIN companies c ON c.id=s.company_id JOIN clients cl ON cl.id=c.client_id LEFT JOIN invoice_identities ii ON ii.invoice_id=i.id`;
  const filter = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  return db.transaction(() => {
    // Filter once, retaining only sort keys. Clamp a stale page after deletions
    // inside the same read so it cannot trigger a second full-history search.
    const ids = connection.prepare(`SELECT * FROM (
      WITH matches AS MATERIALIZED (
        SELECT i.id, i.invoice_date, ii.sequence_number ${from}${filter}
      ), totals AS (SELECT COUNT(*) AS total FROM matches)
      SELECT id, (SELECT total FROM totals) AS total FROM matches
      ORDER BY invoice_date DESC, sequence_number DESC, id DESC
      LIMIT 50 OFFSET (SELECT MIN(?, MAX(0, (total - 1) / 50 * 50)) FROM totals)
    )`).all(...params, (Number(page)-1)*50) as {id:number; total:number}[];
    const total = ids[0]?.total ?? 0;
    const currentPage = Math.min(Number(page), Math.max(1, Math.ceil(total / 50)));
    const rows = ids.length ? connection.prepare(invoiceSelect+` WHERE i.id IN (${ids.map(()=>'?').join(',')}) ORDER BY i.invoice_date DESC, ii.sequence_number DESC, i.id DESC`).all(...ids.map(row=>row.id)) as any[] : [];
    const details=invoiceListDetails(rows);
    return { page: currentPage, pageSize: 50, total, rows: rows.map(inv => {
      const { issuer_snapshot_json: _snapshot, ...summary } = inv;
      return { ...summary, ...details(inv) };
    }) };
  })();
}

export function getInvoicesByDateRange(startDate?: string, endDate?: string, issuerId?: number) {
  const reader = normalRead();
  let query = invoiceSelect;
  const params: any[] = [];
  const conditions: string[] = [];
  if (startDate && endDate) {
    conditions.push('i.invoice_date >= ? AND i.invoice_date <= ?');
    params.push(startDate, endDate);
  }
  if (issuerId !== undefined) {
    conditions.push('ii.issuer_id = ?');
    params.push(issuerId);
  }
  if (conditions.length) query += ` WHERE ${conditions.join(' AND ')}`;
  query += ` ORDER BY i.invoice_date DESC, ii.sequence_number DESC, i.id DESC`;

  const invoices = reader.prepare(query).all(...params) as any[];

  const details=invoiceListDetails(invoices);
  const items=invoiceItemsBatch(db,invoices.map(inv=>inv.id));
  return invoices.map(inv=>hydrateInvoice(inv,items.get(inv.id) ?? [],details(inv)));
}

export function updateInvoiceWithItems(
  id: number,
  invoiceDate: string,
  items: { id?: number, productName: string, name_ro?: string, variant_label?: string, unit?: string, quantity: number, unitPrice: number, totalPrice: number }[]
) {
  const invoice = db.prepare('SELECT invoice_number FROM invoices WHERE id = ?').get(id) as { invoice_number: string } | undefined;
  assertVisible('invoices', id);
  if (!invoice) throw new Error('Factura nu există.');
  return updateInvoiceTransaction(db, id, invoice.invoice_number, invoiceDate, items);
}

export function getInvoiceProductContext(invoiceIdInput: number) {
  const invoiceId = requirePositiveInteger(invoiceIdInput, 'Factura');
  const db = documentReader('invoices', invoiceId);
  const row = db.prepare(`SELECT s.supabase_store_id FROM invoices i
    JOIN stores s ON s.id = i.store_id WHERE i.id = ? AND i.status != 'cancelled'`).get(invoiceId) as { supabase_store_id: string | null } | undefined;
  if (!row) throw new Error('Factura nu există sau este anulată.');
  return { storeExternalId: row.supabase_store_id, products: getCloudProducts().filter((product: any) => Boolean(product.available)) };
}


// Dashboard calculations
export function getBillingStats(issuerId?: number, from?: string, to?: string) {
  const db = normalRead();
  if (from !== undefined || to !== undefined) return weeklyBillingStats(db, issuerId, from!, to!);
  const invoiceIds = db.prepare(`SELECT i.id FROM invoices i LEFT JOIN invoice_identities ii ON ii.invoice_id = i.id WHERE i.status != 'cancelled' AND (? IS NULL OR ii.issuer_id = ?)`).all(issuerId ?? null, issuerId ?? null) as Array<{ id: number }>;
  const batch = getInvoiceFinancialsBatch(db, invoiceIds.map(row=>row.id));
  const rows = invoiceIds.map(row=>batch.get(row.id)!);
  return {
    totalInvoiced: rows.reduce((sum, row) => sum + row.grossAmount, 0),
    totalCredited: rows.reduce((sum, row) => sum + row.creditedAmount, 0),
    totalNet: rows.reduce((sum, row) => sum + row.netAmount, 0),
    totalPaid: rows.reduce((sum, row) => sum + row.cashPaid, 0),
    totalCreditApplied: rows.reduce((sum, row) => sum + row.appliedCredit, 0),
    totalUnpaid: rows.reduce((sum, row) => sum + row.outstanding, 0),
  };
}

export function readCreditNoteDraft(invoiceIds?: number[]) { return getCreditNoteDraft(normalRead(), invoiceIds); }
export function issueCreditNote(data: CreateCreditNoteInput) {
  assertSelectionVisible('invoice_items', data.items.map(item => item.invoiceItemId));
  return createCreditNoteTransaction(db, data);
}
export function listCreditNotes(filters?: any) { return getCreditNotes(normalRead(), filters); }
export function readCreditNote(id: number) {
  requirePositiveInteger(id, 'Credit Note-ul');
  return getCreditNote(documentReader('credit_notes', id), id);
}
export function cancelCreditNote(id: number, reason: string, acknowledgeAccountingRisk: boolean) { assertVisible('credit_notes', id); return cancelCreditNoteTransaction(db, id, reason, acknowledgeAccountingRisk); }
export function transferCredit(data: Parameters<typeof transferCompanyCredit>[1]) {
  assertVisible('companies', data?.companyId);
  return transferCompanyCredit(db,data);
}

export function applyCompanyCredit(data: ApplyCompanyCreditInput) { assertVisible('companies', data.companyId); assertVisible('invoices', data.invoiceId); return applyCompanyCreditTransaction(db, data); }
export function reverseCreditApplication(id: number, reason: string) { assertVisible('invoice_credit_applications', id); return reverseCreditApplicationTransaction(db, id, reason); }
export function setCreditNotePdfState(id: number, pdfPath: string | null, pdfStatus: 'pending' | 'ready' | 'error', cloudStatus?: 'pending' | 'ready' | 'error') {
  db.prepare(`UPDATE credit_notes SET pdf_path = ?, pdf_status = ?, cloud_status = COALESCE(?, cloud_status) WHERE id = ?`).run(pdfPath, pdfStatus, cloudStatus || null, id);
}

export function cancelInvoice(invoiceId: number, reason: string) {
  assertVisible('invoices', invoiceId);
  return cancelInvoiceTransaction(db, invoiceId, reason);
}

export function getBillingTestMode() {
  return { enabled: readBillingTestMode(db) };
}

export function setBillingTestMode(enabled: boolean, confirmation: string) {
  return setBillingTestModeTransaction(db, enabled, confirmation);
}

export function deleteInvoiceForTesting(invoiceId: number, confirmation: string) {
  assertVisible('invoices', invoiceId);
  return deleteInvoiceForTestingTransaction(db, invoiceId, confirmation);
}

export function reissueCancelledInvoice(invoiceId: number, invoiceDate: string) {
  assertVisible('invoices', invoiceId);
  return reissueCancelledWeeklyInvoiceTransaction(db, invoiceId, invoiceDate);
}

export function getCloudProducts() {
  return db.prepare(`
    SELECT * FROM cloud_products
    ORDER BY CASE WHEN display_order IS NULL THEN 1 ELSE 0 END, display_order, name COLLATE NOCASE, id
  `).all();
}

export function syncProductsFromVrBaker(products: VrBakerProduct[], automatic = false) {
  if (!Array.isArray(products) || products.length > 1000) throw new Error('Catalogul VR Baker este prea mare.');
  if (new Set(products.map((product) => product.id)).size !== products.length) {
    throw new Error('Catalogul VR Baker conține produse duplicate.');
  }
  return db.transaction(() => {
    const findByExternalId = db.prepare('SELECT id FROM cloud_products WHERE supabase_product_id = ?');
    const findByName = db.prepare('SELECT id FROM cloud_products WHERE supabase_product_id IS NULL AND LOWER(name) = LOWER(?)');
    const update = db.prepare(`
      UPDATE cloud_products
      SET name = ?, name_ro = ?, variant_label = ?, unit = ?, category = ?, price_standard = ?, available = ?, display_order = ?, supabase_product_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `);
    const insert = db.prepare(`
      INSERT INTO cloud_products (supabase_product_id, name, name_ro, variant_label, unit, category, price_standard, available, display_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const product of products) {
      const local = (findByExternalId.get(product.id) || findByName.get(product.name)) as { id: number } | undefined;
      const values = [
        product.name,
        product.nameRo || null,
        product.variantLabel || null,
        product.unit || null,
        product.category || null,
        product.priceStandard,
        1, // Internal billing includes products hidden from customer ordering.
        product.displayOrder,
      ] as const;
      if (local) update.run(...values, product.id, local.id);
      else insert.run(product.id, ...values);
    }
    // Leave retirements and historical document ordering to explicit reconciliation.
    if (automatic) return products.length;
    if (products.length > 0) {
      const placeholders = products.map(() => '?').join(', ');
      db.prepare(`
        UPDATE cloud_products
        SET available = 0, updated_at = CURRENT_TIMESTAMP
        WHERE supabase_product_id IS NOT NULL
          AND supabase_product_id NOT IN (${placeholders})
          AND available != 0
      `).run(...products.map((product) => product.id));
    }
    // Even a no-op UPDATE triggers PDF invalidation and publication. Compare
    // null-safely and still repair stale orders on older or imported lines.
    db.prepare(`
      UPDATE invoice_items
      SET product_order = (
        SELECT cp.display_order FROM cloud_products cp
        WHERE cp.supabase_product_id = invoice_items.external_product_id
        LIMIT 1
      )
      WHERE external_product_id IS NOT NULL
        AND (
          SELECT cp.display_order IS NOT invoice_items.product_order FROM cloud_products cp
          WHERE cp.supabase_product_id = invoice_items.external_product_id
          LIMIT 1
        )
    `).run();
    db.prepare(`
      UPDATE credit_note_items
      SET product_order = (
        SELECT item.product_order FROM invoice_items item
        WHERE item.id = credit_note_items.source_invoice_item_id
      )
      WHERE (
        SELECT item.product_order IS NOT credit_note_items.product_order FROM invoice_items item
        WHERE item.id = credit_note_items.source_invoice_item_id
      )
    `).run();
    return products.length;
  })();
}

export function syncEntitiesFromVrBaker(companies: VrBakerCompany[], stores: VrBakerStore[], options: {complete?:boolean} = {}) {
  return db.transaction(() => {
    ({ companies, stores } = resolveVrBakerEntities(companies, stores));
    assertEntitySyncSafe(db,companies,stores,options.complete === true);
    const companyIds = new Map<string, number>();
    for (const company of companies) {
      const clientId = upsertClientFromSupabase({ id: company.id, name: company.name });
      const companyId = upsertCompanyFromSupabase({
        id: company.id,
        name: company.name,
        vat_number: company.vatNumber,
        registration_number: company.registrationNumber,
        address: company.address,
      }, clientId);
      companyIds.set(company.id.toLowerCase(), companyId);
    }
    let unassignedCompanyId: number | undefined;
    for (const store of stores) {
      let companyId = store.company ? companyIds.get(store.company.id.toLowerCase()) : undefined;
      if (!companyId) {
        const clientId = upsertClientFromSupabase({ id: 'vrbaker-unassigned-client', name: 'Magazine fără companie mamă' });
        unassignedCompanyId ||= upsertCompanyFromSupabase({ id: 'vrbaker-unassigned-company', name: 'Magazine neasociate' }, clientId);
        companyId = unassignedCompanyId;
      }
      upsertStoreFromSupabase({ id: store.id, name: store.name, address: store.address, postcode: store.postcode, client_company_id: store.company?.id || '' }, companyId);
      db.prepare('UPDATE stores SET phone = ? WHERE supabase_store_id = ?').run(store.phone || null, store.id);
    }
    // Weekly billing/protected previews pass partial lists. Only the counted full
    // entity export may infer absence; partial imports never mark other clients missing.
    const presence = options.complete === true ? reconcileEntityPresence(db,companies,stores) : {missingCompanies:0,missingStores:0,inactiveStores:0};
    const duplicates = flagPossibleCompanyDuplicates(db.prepare('SELECT name FROM companies').all() as {name:string}[]).filter(row=>row.possible_duplicate).length;
    return { companies: companies.length, stores: stores.length, ...presence, possibleDuplicates:duplicates };
  })();
}

export function getWeeklyImportState(storeExternalId: string, periodStart: string, periodEnd: string, fingerprint: string) {
  const row = db.prepare(`
    WITH RECURSIVE chain(root_id, invoice_id) AS (
      SELECT invoice_id, invoice_id FROM invoice_import_batches
      UNION ALL
      SELECT chain.root_id, r.replacement_invoice_id FROM chain JOIN invoice_replacements r ON r.cancelled_invoice_id = chain.invoice_id
    )
    SELECT b.invoice_id AS source_invoice_id, b.source_fingerprint,
           current.id AS invoice_id,
           current.invoice_number, current.invoice_date, current.status,
           ii.issuer_id, ii.reference AS invoice_reference, ii.issuer_snapshot_json,
           bi.legal_name AS issuer_name, bi.code AS issuer_code, bi.color AS issuer_color
    FROM invoice_import_batches b
    JOIN invoices original ON original.id = b.invoice_id
    JOIN chain ON chain.root_id = original.id
    JOIN invoices current ON current.id = chain.invoice_id
    LEFT JOIN invoice_identities ii ON ii.invoice_id = current.id
    LEFT JOIN billing_issuers bi ON bi.id = ii.issuer_id
    WHERE b.source = 'vrbaker' AND b.store_external_id = ? AND b.period_start = ? AND b.period_end = ?
      AND NOT EXISTS (SELECT 1 FROM invoice_replacements r WHERE r.cancelled_invoice_id = current.id)
  `).get(storeExternalId, periodStart, periodEnd) as any;
  if (!row) return { billingState: 'ready' as const };
  return {
    billingState: row.status === 'cancelled'
      ? 'cancelled' as const
      : row.source_fingerprint === fingerprint ? 'invoiced' as const : 'source_changed' as const,
    assignedInvoiceId: row.invoice_id,
    assignedInvoiceNumber: row.invoice_number,
    assignedInvoiceDate: row.invoice_date,
    issuerId: row.issuer_id,
    issuerName: row.issuer_name,
    issuerCode: row.issuer_code,
    issuerColor: row.issuer_color,
    issuerSettings: invoiceSettingsFromIdentity(row),
  };
}

export function getIssuerPreviewByStoreExternalId(storeExternalId: string) {
  const row = db.prepare(`
    SELECT bi.* FROM stores s JOIN companies c ON c.id = s.company_id
    JOIN billing_issuers bi ON bi.id = c.issuer_id
    WHERE s.supabase_store_id = ?
  `).get(storeExternalId) as any;
  if (!row) return null;
  return {
    issuerId: row.id,
    issuerName: row.legal_name,
    issuerCode: row.code,
    issuerColor: row.color,
    issuerReady: Boolean(row.is_active && row.address && row.company_number && row.invoice_series && row.bank_name_1 && row.account_number_1 && row.sort_code_1 && (!row.vat_registered || row.vat_number)),
    issuerInvoiceSeries: row.invoice_series,
    issuerNextInvoiceNumber: row.next_invoice_number,
    estimatedInvoiceReference: row.invoice_series ? `${row.invoice_series}-${row.next_invoice_number}` : null,
  };
}

export function createWeeklyInvoices(orders: WeeklyInvoiceInput[], invoiceDate: string, auditContext?: WeeklyInvoiceBatchAuditContext) {
  assertSelectionVisible('stores', orders.map(order => order.storeId));
  return createWeeklyInvoiceBatchTransaction(db, orders, invoiceDate, auditContext);
}
