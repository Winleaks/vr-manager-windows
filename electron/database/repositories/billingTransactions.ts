import {invoiceStockRows,invoiceStockDelta,changeInvoiceStockState} from '../pastryInvoiceStock.ts';
import { normalBillingReadDatabase } from '../normalBillingVisibility.ts';
import {assertDriverCashPaymentMutable} from '../driverCashGuard.ts';
import type Database from 'better-sqlite3';
import type { InvoiceIssuerChangeInput } from '../../../src/shared/invoiceIssuerChange.ts';
import type { UpdatePaymentInput } from '../../../src/shared/paymentEdit.ts';
import type { DeletePaymentInput } from '../../../src/shared/paymentDeletion.ts';
import { calculateOneOffVat, type OneOffVatRate } from '../../../src/shared/invoiceVat.ts';
export type { UpdatePaymentInput } from '../../../src/shared/paymentEdit.ts';
export type { DeletePaymentInput } from '../../../src/shared/paymentDeletion.ts';
import {
  optionalText,
  requireFiniteNonNegative,
  requireFinitePositive,
  requireIsoDate,
  requireMoneyPositive,
  requirePositiveInteger,
  requireText,
} from '../businessValidation.ts';
import {
  isIssuerReady,
  issuerSnapshot,
  type BillingIssuerRow,
} from '../billingIssuers.ts';
import {
  addPaymentCreditEntry,
  applyAvailableCreditToNewInvoice,
  cancelCreditNoteTransaction,
  getInvoiceFinancials,
  getInvoiceFinancialsBatch,
  syncCompanyCreditBalance,
  syncInvoiceFinancialStatus,
} from '../creditNotes.ts';

type SqliteDatabase = Database.Database;
const EPSILON = 0.005;

function ensureInvoiceProductColumns(connection: SqliteDatabase) {
  const columns = new Set((connection.prepare('PRAGMA table_info(invoice_items)').all() as Array<{ name: string }>).map((row) => row.name));
  if (!columns.has('external_product_id')) connection.exec('ALTER TABLE invoice_items ADD COLUMN external_product_id TEXT;');
  if (!columns.has('finished_product_id')) connection.exec('ALTER TABLE invoice_items ADD COLUMN finished_product_id INTEGER;');
  if (!columns.has('product_order')) connection.exec('ALTER TABLE invoice_items ADD COLUMN product_order INTEGER;');
}

export interface InvoiceItemInput {
  id?: number;
  remove?: boolean;
  productId?: number;
  productName: string;
  name_ro?: string;
  variant_label?: string;
  unit?: string;
  quantity: number;
  unitPrice: number;
  totalPrice?: number;
  externalProductId?: string;
  productOrder?: number | null;
}

export interface InvoiceOrderInput {
  storeId: number;
  items: InvoiceItemInput[];
}

export interface ManualInvoiceInput {
  storeId?: number;
  invoiceDate: string;
  issuerId?: number;
  vatRatePercent?: OneOffVatRate;
  oneOffCustomer?: {
    name: string;
    address?: string;
    cui?: string;
    regCom?: string;
    phone?: string;
  };
  items: Array<{
    productId?: number;
    productName?: string;
    nameRo?: string;
    unit?: string;
    quantity: number;
    unitPrice: number;
  }>;
}

export interface WeeklyInvoiceInput extends InvoiceOrderInput {
  storeExternalId: string;
  periodStart: string;
  periodEnd: string;
  sourceFingerprint: string;
  sourceOrders: Array<{ id: string; updatedAt: string }>;
}

export interface WeeklyInvoiceBatchAuditContext {
  kind: 'zone';
  zoneId: string | null;
  zoneName: string;
  driverId: string | null;
  driverName: string | null;
  storeCount: number;
}

export interface CompanyPaymentInput {
  companyId: number;
  issuerId?: number;
  invoiceId?: number;
  amount: number;
  paymentDate: string;
  method: string;
  bankName?: string;
  notes?: string;
}

interface InvoiceRow {
  id: number;
  total_amount: number;
  paid_amount: number;
}

function recordIssuerPaymentTransaction(connection: SqliteDatabase, data: CompanyPaymentInput) {
  const companyId = requirePositiveInteger(data.companyId, 'Compania');
  const invoiceId = data.invoiceId === undefined ? undefined : requirePositiveInteger(data.invoiceId, 'Factura');
  const amount = requireFinitePositive(data.amount, 'Suma încasată');
  const paymentDate = requireIsoDate(data.paymentDate, 'Data plății');
  const method = requireText(data.method, 'Metoda de plată', 100);
  const bankName = optionalText(data.bankName, 'Numele băncii', 200);
  const notes = optionalText(data.notes, 'Observațiile plății');

  return connection.transaction(() => {
    const reader = connection.prepare("SELECT 1 FROM sqlite_master WHERE name='normal_billing_visibility'").get() ? normalBillingReadDatabase(connection, companyId) : connection;
    const hasCreditLedger = Boolean(connection.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'company_credit_entries'").get());
    const company = connection.prepare('SELECT client_id, issuer_id FROM companies WHERE id = ? AND is_active = 1').get(companyId) as { client_id: number; issuer_id: number | null } | undefined;
    if (!company) throw new Error('Compania nu există sau este inactivă.');
    let issuerId = data.issuerId === undefined ? undefined : requirePositiveInteger(data.issuerId, 'Emitentul');
    if (invoiceId) {
      const identity = reader.prepare(`
        SELECT ii.issuer_id FROM invoice_identities ii
        JOIN invoices i ON i.id = ii.invoice_id JOIN stores s ON s.id = i.store_id
        WHERE ii.invoice_id = ? AND s.company_id = ? AND i.status != 'cancelled'
      `).get(invoiceId, companyId) as { issuer_id: number } | undefined;
      if (!identity) throw new Error('Factura nu aparține companiei selectate sau este anulată.');
      if (issuerId && issuerId !== identity.issuer_id) throw new Error('Factura aparține altei societăți emitente.');
      issuerId = identity.issuer_id;
    }
    issuerId ||= company.issuer_id || undefined;
    if (!issuerId) throw new Error('Selectează societatea emitentă pentru această încasare.');
    const issuer = connection.prepare('SELECT id FROM billing_issuers WHERE id = ? AND is_active = 1').get(issuerId);
    if (!issuer) throw new Error('Societatea emitentă nu este activă.');

    connection.prepare('INSERT OR IGNORE INTO company_issuer_credits (company_id, issuer_id, balance) VALUES (?, ?, 0)').run(companyId, issuerId);
    const creditRow = connection.prepare('SELECT balance FROM company_issuer_credits WHERE company_id = ? AND issuer_id = ?').get(companyId, issuerId) as { balance: number };
    const currentCredit = requireFiniteNonNegative(creditRow.balance, 'Soldul de credit al companiei');
    let remaining = amount;
    const allocations: Array<{ invoiceId: number | null; amount: number }> = [];
    const insertPayment = connection.prepare(`
      INSERT INTO payments (client_id, company_id, invoice_id, issuer_id, amount, payment_date, method, bank_name, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const updateInvoice = connection.prepare('UPDATE invoices SET paid_amount = ?, status = ? WHERE id = ?');
    const allocateToInvoice = (invoice: InvoiceRow, allocationNotes: string | null, outstanding?: number) => {
      const total = requireFiniteNonNegative(invoice.total_amount, 'Totalul facturii');
      const paid = requireFiniteNonNegative(invoice.paid_amount, 'Suma achitată a facturii');
      const due = outstanding ?? (hasCreditLedger ? getInvoiceFinancials(connection, invoice.id).outstanding : Math.max(0, total - paid));
      const allocated = Math.min(remaining, due);
      if (allocated <= 0) return;
      const newPaid = paid + allocated;
      insertPayment.run(company.client_id, companyId, invoice.id, issuerId, allocated, paymentDate, method, bankName, allocationNotes);
      updateInvoice.run(newPaid, newPaid >= total - 0.01 ? 'paid' : 'partial', invoice.id);
      if (hasCreditLedger) syncInvoiceFinancialStatus(connection, invoice.id);
      allocations.push({ invoiceId: invoice.id, amount: allocated });
      remaining -= allocated;
    };

    if (invoiceId) {
      const selected = reader.prepare(`
        SELECT i.id, i.total_amount, i.paid_amount FROM invoices i
        JOIN stores s ON s.id = i.store_id JOIN invoice_identities ii ON ii.invoice_id = i.id
        WHERE i.id = ? AND s.company_id = ? AND ii.issuer_id = ? AND i.status != 'cancelled'
      `).get(invoiceId, companyId, issuerId) as InvoiceRow | undefined;
      if (!selected) throw new Error('Factura nu aparține companiei și emitentului selectat.');
      allocateToInvoice(selected, notes);
    }
    if (remaining > 0.000001) {
      const unpaid = reader.prepare(`
        SELECT i.id, i.total_amount, i.paid_amount FROM invoices i
        JOIN stores s ON s.id = i.store_id JOIN invoice_identities ii ON ii.invoice_id = i.id
        WHERE s.company_id = ? AND ii.issuer_id = ? AND i.status != 'cancelled'
          AND i.total_amount > i.paid_amount
          AND (? IS NULL OR i.id != ?)
        ORDER BY i.invoice_date ASC, i.id ASC
      `).all(companyId, issuerId, invoiceId || null, invoiceId || null) as InvoiceRow[];
      // Only compute credit for visible candidates, stopping once the payment is exhausted.
      for (let offset = 0; offset < unpaid.length && remaining > 0.000001; offset += 100) {
        const batch = unpaid.slice(offset, offset + 100);
        const amounts = hasCreditLedger ? getInvoiceFinancialsBatch(connection, batch.map(row => row.id)) : null;
        for (const invoice of batch) {
          if (remaining <= 0.000001) break;
          const due = amounts?.get(invoice.id)?.outstanding;
          if (amounts && due === undefined) throw new Error('Factura nu există.');
          if (due !== undefined ? due <= EPSILON : invoice.total_amount - invoice.paid_amount <= 0.01) continue;
          allocateToInvoice(invoice, notes ? `${notes} (Distribuire automată surplus)` : 'Distribuire automată surplus pe factură restantă', due);
        }
      }
    }
    if (remaining > 0.000001) {
      const creditNotes = notes ? `${notes} (Avans / Credit companie)` : 'Avans / Credit înregistrat în balanța companiei';
      const payment = insertPayment.run(company.client_id, companyId, null, issuerId, remaining, paymentDate, method, bankName, creditNotes);
      if (hasCreditLedger) addPaymentCreditEntry(connection, companyId, issuerId, Number(payment.lastInsertRowid), remaining);
      else connection.prepare('UPDATE company_issuer_credits SET balance = ?, updated_at = CURRENT_TIMESTAMP WHERE company_id = ? AND issuer_id = ?').run(currentCredit + remaining, companyId, issuerId);
      allocations.push({ invoiceId: null, amount: remaining });
      remaining = 0;
    }
    if (!hasCreditLedger) {
      const aggregateCredit = (connection.prepare('SELECT COALESCE(SUM(balance), 0) AS value FROM company_issuer_credits WHERE company_id = ?').get(companyId) as { value: number }).value;
      connection.prepare('UPDATE companies SET credit_balance = ? WHERE id = ?').run(aggregateCredit, companyId);
    }
    connection.prepare(`INSERT INTO billing_audit_events (event_type, issuer_id, company_id, details) VALUES ('payment_recorded', ?, ?, ?)`)
      .run(issuerId, companyId, JSON.stringify({ amount, invoiceId: invoiceId || null, allocations: allocations.length }));
    return { allocations, issuerId };
  })();
}

function validateInvoiceItems(connection: SqliteDatabase, itemsInput: InvoiceItemInput[]) {
  if (!Array.isArray(itemsInput) || itemsInput.length === 0 || itemsInput.length > 1000) {
    throw new Error('Factura trebuie să conțină între 1 și 1000 de poziții.');
  }
  const findCatalogOrder = connection.prepare('SELECT display_order FROM cloud_products WHERE supabase_product_id = ? LIMIT 1');
  const items = itemsInput.map((item) => {
    const productName = requireText(item.productName, 'Denumirea produsului', 300);
    const nameRo = optionalText(item.name_ro, 'Denumirea produsului în română', 300);
    const variantLabel = optionalText(item.variant_label, 'Varianta produsului', 200);
    const unit = optionalText(item.unit, 'Unitatea produsului', 50);
    const quantity = requireFinitePositive(item.quantity, `Cantitatea pentru ${productName}`);
    const unitPrice = requireFiniteNonNegative(item.unitPrice, `Prețul pentru ${productName}`);
    const totalPrice = quantity * unitPrice;
    if (!Number.isFinite(totalPrice)) throw new Error(`Totalul pentru ${productName} nu este valid.`);
    const externalProductId = optionalText(item.externalProductId, 'ID-ul extern al produsului', 100);
    const catalogOrder = externalProductId
      ? (findCatalogOrder.get(externalProductId) as { display_order: number | null } | undefined)?.display_order
      : null;
    const productOrder = item.productOrder === null || item.productOrder === undefined
      ? catalogOrder ?? null
      : Number(item.productOrder);
    if (productOrder !== null && (!Number.isSafeInteger(productOrder) || productOrder < 0 || productOrder > 1_000_000)) {
      throw new Error(`Ordinea produsului ${productName} nu este validă.`);
    }
    return { productName, name_ro: nameRo, variant_label: variantLabel, unit, quantity, unitPrice, totalPrice, externalProductId, productOrder };
  }).sort((a, b) => {
    const orderA = a.productOrder ?? Number.MAX_SAFE_INTEGER;
    const orderB = b.productOrder ?? Number.MAX_SAFE_INTEGER;
    return orderA - orderB || a.productName.localeCompare(b.productName, 'en-GB') || a.unitPrice - b.unitPrice;
  });
  const totalAmount = items.reduce((sum, item) => sum + item.totalPrice, 0);
  if (!Number.isFinite(totalAmount)) throw new Error('Totalul facturii nu este valid.');
  return { items, totalAmount };
}

function resolveAddedCatalogItem(connection: SqliteDatabase, item: InvoiceItemInput): InvoiceItemInput {
  const productId = requirePositiveInteger(item.productId, 'Produsul din catalog');
  const product = connection.prepare('SELECT * FROM cloud_products WHERE id = ?').get(productId) as {
    name: string; name_ro: string | null; variant_label: string | null; unit: string | null;
    available: number; supabase_product_id: string | null; display_order: number | null;
  } | undefined;
  if (!product || !product.available) throw new Error('Produsul selectat nu mai este disponibil în catalog.');
  // Names/identity come from SQLite. The operator may override this invoice's price.
  return { productName: product.name, name_ro: product.name_ro || undefined,
    variant_label: product.variant_label || undefined, unit: product.unit || undefined,
    externalProductId: product.supabase_product_id || undefined, productOrder: product.display_order,
    quantity: item.quantity, unitPrice: item.unitPrice };
}

export function createInvoiceBatchTransaction(
  connection: SqliteDatabase,
  orders: InvoiceOrderInput[],
  invoiceDateInput: string,
  auditEventType: 'invoice_batch_issued' | 'manual_invoice_issued' | 'manual_one_off_invoice_issued' = 'invoice_batch_issued',
) {
  ensureInvoiceProductColumns(connection);
  const invoiceDate = requireIsoDate(invoiceDateInput, 'Data facturii');
  if (!Array.isArray(orders) || orders.length === 0 || orders.length > 500) {
    throw new Error('Lotul trebuie să conțină între 1 și 500 de facturi.');
  }

  return connection.transaction(() => {
    const hasIssuerSchema = Boolean(connection.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'billing_issuers'").get());
    if (hasIssuerSchema) {
      const resolveStore = connection.prepare(`SELECT s.id, c.issuer_id FROM stores s JOIN companies c ON c.id = s.company_id WHERE s.id = ? AND s.is_active = 1 AND c.is_active = 1`);
      const getIssuer = connection.prepare('SELECT * FROM billing_issuers WHERE id = ?');
      const prepared = orders.map((order) => {
        const storeId = requirePositiveInteger(order.storeId, 'Magazinul');
        const store = resolveStore.get(storeId) as { id: number; issuer_id: number | null } | undefined;
        if (!store?.issuer_id) throw new Error('Magazinul nu există sau compania sa nu are emitent.');
        const issuer = getIssuer.get(store.issuer_id) as BillingIssuerRow | undefined;
        if (!issuer || !isIssuerReady(issuer)) throw new Error('Emitentul companiei nu este activ și configurat complet.');
        return { storeId, issuer, ...validateInvoiceItems(connection, order.items) };
      });
      const nextByIssuer = new Map<number, number>();
      const insertInvoice = connection.prepare("INSERT INTO invoices (store_id, invoice_number, invoice_date, total_amount, paid_amount, status) VALUES (?, ?, ?, ?, 0, 'unpaid')");
      const insertIdentity = connection.prepare('INSERT INTO invoice_identities (invoice_id, issuer_id, series, sequence_number, reference, issuer_snapshot_json) VALUES (?, ?, ?, ?, ?, ?)');
      const insertItem = connection.prepare('INSERT INTO invoice_items (invoice_id, product_name, product_name_ro, variant_label, unit, quantity, unit_price, total_price, product_order, external_product_id, finished_product_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT id FROM finished_products WHERE external_product_id = ? LIMIT 1))');
      const created: Array<{ invoiceId: number; invoiceNumber: string; totalAmount: number; issuerId: number; issuerSettings: ReturnType<typeof issuerSnapshot> }> = [];
      for (const row of prepared) {
        const sequence = nextByIssuer.get(row.issuer.id) ?? row.issuer.next_invoice_number;
        const reference = `${row.issuer.invoice_series}-${sequence}`;
        const invoiceId = Number(insertInvoice.run(row.storeId, reference, invoiceDate, row.totalAmount).lastInsertRowid);
        const snapshot = issuerSnapshot(row.issuer);
        insertIdentity.run(invoiceId, row.issuer.id, row.issuer.invoice_series, sequence, reference, JSON.stringify(snapshot));
        for (const item of row.items) insertItem.run(invoiceId, item.productName, item.name_ro, item.variant_label, item.unit, item.quantity, item.unitPrice, item.totalPrice, item.productOrder, item.externalProductId, item.externalProductId);
        invoiceStockDelta(connection,invoiceId,[],invoiceStockRows(connection,invoiceId));
        applyAvailableCreditToNewInvoice(connection, invoiceId);
        created.push({ invoiceId, invoiceNumber: reference, totalAmount: row.totalAmount, issuerId: row.issuer.id, issuerSettings: snapshot });
        nextByIssuer.set(row.issuer.id, sequence + 1);
      }
      for (const [issuerId, next] of nextByIssuer) {
        const original = prepared.find((row) => row.issuer.id === issuerId)!.issuer.next_invoice_number;
        if (connection.prepare('UPDATE billing_issuers SET next_invoice_number = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND next_invoice_number = ?').run(next, issuerId, original).changes !== 1) throw new Error('Contorul emitentului a fost modificat concurent.');
        connection.prepare(`INSERT INTO billing_audit_events (event_type, issuer_id, details) VALUES (?, ?, ?)`)
          .run(auditEventType, issuerId, JSON.stringify({ count: created.filter((invoice) => invoice.issuerId === issuerId).length, firstSequence: original, nextSequence: next }));
      }
      return created;
    }

    const setting = connection.prepare(
      "SELECT value FROM app_settings WHERE key = 'invoice_start_number'",
    ).get() as { value: string } | undefined;
    let currentNumber = Number.parseInt(setting?.value || '1', 10);
    if (!Number.isSafeInteger(currentNumber) || currentNumber <= 0) {
      throw new Error('Contorul de facturi nu este valid.');
    }

    const storeExists = connection.prepare('SELECT id FROM stores WHERE id = ? AND is_active = 1');
    const insertInvoice = connection.prepare(`
      INSERT INTO invoices (store_id, invoice_number, invoice_date, total_amount, paid_amount, status)
      VALUES (?, ?, ?, ?, 0, 'unpaid')
    `);
    const insertItem = connection.prepare(`
      INSERT INTO invoice_items (invoice_id, product_name, product_name_ro, variant_label, unit, quantity, unit_price, total_price, product_order, external_product_id, finished_product_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT id FROM finished_products WHERE external_product_id = ? LIMIT 1))
    `);
    const created: Array<{ invoiceId: number; invoiceNumber: string; totalAmount: number }> = [];

    for (const order of orders) {
      const storeId = requirePositiveInteger(order.storeId, 'Magazinul');
      if (!storeExists.get(storeId)) throw new Error('Magazinul facturat nu există sau este inactiv.');
      const { items, totalAmount } = validateInvoiceItems(connection, order.items);

      const invoiceNumber = String(currentNumber);
      const invoice = insertInvoice.run(storeId, invoiceNumber, invoiceDate, totalAmount);
      const invoiceId = Number(invoice.lastInsertRowid);
      for (const item of items) {
        insertItem.run(invoiceId, item.productName, item.name_ro, item.variant_label, item.unit, item.quantity, item.unitPrice, item.totalPrice, item.productOrder, item.externalProductId, item.externalProductId);
      }
      invoiceStockDelta(connection,invoiceId,[],invoiceStockRows(connection,invoiceId));
      created.push({ invoiceId, invoiceNumber, totalAmount });
      currentNumber += 1;
      if (!Number.isSafeInteger(currentNumber)) throw new Error('Contorul de facturi a depășit limita acceptată.');
    }

    connection.prepare(`
      INSERT INTO app_settings (key, value) VALUES ('invoice_start_number', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(String(currentNumber));
    return created;
  })();
}

export function createManualInvoiceTransaction(
  connection: SqliteDatabase,
  input: ManualInvoiceInput,
) {
  const invoiceDate = requireIsoDate(input?.invoiceDate, 'Data facturii');
  if (!Array.isArray(input?.items) || input.items.length === 0 || input.items.length > 200) {
    throw new Error('Factura manuală trebuie să conțină între 1 și 200 de produse.');
  }

  if (input.oneOffCustomer) {
    if (input.storeId !== undefined) throw new Error('Factura ocazională nu poate combina clientul permanent cu datele clientului ocazional.');
    const customerName = requireText(input.oneOffCustomer.name, 'Numele clientului', 300);
    const address = optionalText(input.oneOffCustomer.address, 'Adresa clientului', 500);
    const cui = optionalText(input.oneOffCustomer.cui, 'CUI / VAT al clientului', 100);
    const regCom = optionalText(input.oneOffCustomer.regCom, 'Numărul de înregistrare al clientului', 100);
    const phone = optionalText(input.oneOffCustomer.phone, 'Telefonul clientului', 100);
    const issuerId = requirePositiveInteger(input.issuerId, 'Societatea emitentă');
    const issuer = connection.prepare('SELECT * FROM billing_issuers WHERE id = ? AND is_active = 1').get(issuerId) as BillingIssuerRow | undefined;
    if (!issuer || !isIssuerReady(issuer)) throw new Error('Societatea emitentă selectată nu este configurată complet.');
    const vatRate = input.vatRatePercent ?? 0;
    if (vatRate !== 0 && vatRate !== 20) throw new Error('Cota VAT pentru factura ocazională este invalidă.');
    if (vatRate === 20 && (!issuer.vat_registered || !issuer.vat_number)) throw new Error('VAT 20% poate fi perceput numai de o societate înregistrată VAT, cu număr VAT configurat.');
    const items: InvoiceItemInput[] = input.items.map((item, index) => ({
      productName: requireText(item.productName, `Denumirea produsului ${index + 1}`, 300),
      name_ro: optionalText(item.nameRo, `Denumirea produsului ${index + 1} în română`, 300) || undefined,
      unit: optionalText(item.unit, `Unitatea produsului ${index + 1}`, 50) || 'buc',
      quantity: requireFinitePositive(item.quantity, `Cantitatea pentru produsul ${index + 1}`),
      unitPrice: requireFiniteNonNegative(item.unitPrice, `Prețul pentru produsul ${index + 1}`),
      productOrder: index,
    }));
    const vat = calculateOneOffVat(items.map(item => ({ quantity: item.quantity, unitPrice: item.unitPrice })), vatRate);
    return connection.transaction(() => {
      const clientId = Number(connection.prepare('INSERT INTO clients (name, is_one_off) VALUES (?, 1)').run(customerName).lastInsertRowid);
      const companyId = Number(connection.prepare(`INSERT INTO companies
        (client_id, name, cui, reg_com, address, phone, issuer_id, is_one_off)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1)`).run(clientId, customerName, cui, regCom, address, phone, issuerId).lastInsertRowid);
      const storeId = Number(connection.prepare(`INSERT INTO stores
        (company_id, name, address, phone, is_one_off) VALUES (?, ?, ?, ?, 1)`).run(companyId, customerName, address, phone).lastInsertRowid);
      const created = createInvoiceBatchTransaction(connection, [{ storeId, items }], invoiceDate, 'manual_one_off_invoice_issued')[0];
      connection.prepare('UPDATE invoices SET vat_rate_percent = ?, vat_net_amount = ?, vat_amount = ?, total_amount = ? WHERE id = ?')
        .run(vatRate, vat.netAmount, vat.vatAmount, vat.totalAmount, created.invoiceId);
      connection.prepare(`INSERT INTO billing_audit_events (event_type, issuer_id, company_id, invoice_id, details)
        VALUES ('one_off_invoice_vat_selected', ?, ?, ?, ?)`)
        .run(issuerId, companyId, created.invoiceId, JSON.stringify({ vatRatePercent: vatRate, netAmount: vat.netAmount, vatAmount: vat.vatAmount, totalAmount: vat.totalAmount }));
      return { ...created, totalAmount: vat.totalAmount };
    })();
  }

  if (input.vatRatePercent !== undefined) throw new Error('Alegerea VAT este disponibilă numai pentru clientul ocazional.');

  const storeId = requirePositiveInteger(input?.storeId, 'Magazinul');
  const productIds = input.items.map((item) => requirePositiveInteger(item.productId, 'Produsul'));
  if (new Set(productIds).size !== productIds.length) {
    throw new Error('Același produs nu poate apărea de mai multe ori pe factura manuală.');
  }

  const findProduct = connection.prepare(`
    SELECT id, supabase_product_id, name, name_ro, unit, available, display_order
    FROM cloud_products
    WHERE id = ?
  `);
  const items: InvoiceItemInput[] = input.items.map((item, index) => {
    const product = findProduct.get(productIds[index]) as {
      id: number;
      supabase_product_id: string | null;
      name: string;
      name_ro: string | null;
      unit: string | null;
      available: number;
      display_order: number | null;
    } | undefined;
    if (!product) throw new Error('Unul dintre produsele selectate nu mai există în catalog.');
    if (!product.available) throw new Error(`Produsul „${product.name}” nu mai este disponibil în catalog.`);
    return {
      productName: product.name,
      name_ro: product.name_ro || undefined,
      unit: product.unit || undefined,
      quantity: requireFinitePositive(item.quantity, `Cantitatea pentru ${product.name}`),
      unitPrice: requireFiniteNonNegative(item.unitPrice, `Prețul pentru ${product.name}`),
      externalProductId: product.supabase_product_id || undefined,
      productOrder: product.display_order,
    };
  });

  return createInvoiceBatchTransaction(
    connection,
    [{ storeId, items }],
    invoiceDate,
    'manual_invoice_issued',
  )[0];
}

export function createWeeklyInvoiceBatchTransaction(
  connection: SqliteDatabase,
  orders: WeeklyInvoiceInput[],
  invoiceDateInput: string,
  auditContext?: WeeklyInvoiceBatchAuditContext,
) {
  ensureInvoiceProductColumns(connection);
  const invoiceDate = requireIsoDate(invoiceDateInput, 'Data facturii');
  if (!Array.isArray(orders) || orders.length === 0 || orders.length > 500) {
    throw new Error('Lotul trebuie să conțină între 1 și 500 de facturi.');
  }
  return connection.transaction(() => {
    const hasIssuerSchema = Boolean(connection.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'billing_issuers'").get());
    if (hasIssuerSchema) {
      const existingWeek = connection.prepare(`SELECT invoice_id FROM invoice_import_batches WHERE source = 'vrbaker' AND store_external_id = ? AND period_start = ? AND period_end = ?`);
      const existingOrder = connection.prepare('SELECT external_order_id FROM invoice_source_orders WHERE external_order_id = ?');
      const resolveStore = connection.prepare(`
        SELECT s.id, c.issuer_id
        FROM stores s JOIN companies c ON c.id = s.company_id
        WHERE s.id = ? AND s.is_active = 1 AND c.is_active = 1
      `);
      const getIssuer = connection.prepare('SELECT * FROM billing_issuers WHERE id = ?');
      const insertInvoice = connection.prepare("INSERT INTO invoices (store_id, invoice_number, invoice_date, total_amount, paid_amount, status) VALUES (?, ?, ?, ?, 0, 'unpaid')");
      const insertIdentity = connection.prepare(`
        INSERT INTO invoice_identities (invoice_id, issuer_id, series, sequence_number, reference, issuer_snapshot_json)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      const insertItem = connection.prepare('INSERT INTO invoice_items (invoice_id, product_name, product_name_ro, variant_label, unit, quantity, unit_price, total_price, product_order, external_product_id, finished_product_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT id FROM finished_products WHERE external_product_id = ? LIMIT 1))');
      const insertBatch = connection.prepare("INSERT INTO invoice_import_batches (invoice_id, source, store_external_id, period_start, period_end, source_fingerprint) VALUES (?, 'vrbaker', ?, ?, ?, ?)");
      const insertSource = connection.prepare('INSERT INTO invoice_source_orders (batch_id, external_order_id, external_updated_at) VALUES (?, ?, ?)');
      const prepared: Array<{
        order: WeeklyInvoiceInput;
        storeId: number;
        externalId: string;
        periodStart: string;
        periodEnd: string;
        issuer: BillingIssuerRow;
        items: ReturnType<typeof validateInvoiceItems>['items'];
        totalAmount: number;
      }> = [];
      const nextByIssuer = new Map<number, number>();

      for (const order of orders) {
        const storeId = requirePositiveInteger(order.storeId, 'Magazinul');
        const externalId = requireText(order.storeExternalId, 'ID-ul extern al magazinului', 64);
        const periodStart = requireIsoDate(order.periodStart, 'Începutul săptămânii');
        const periodEnd = requireIsoDate(order.periodEnd, 'Sfârșitul săptămânii');
        const store = resolveStore.get(storeId) as { id: number; issuer_id: number | null } | undefined;
        if (!store) throw new Error('Magazinul facturat nu există sau este inactiv.');
        if (!store.issuer_id) throw new Error('Compania magazinului nu are un emitent atribuit.');
        const issuer = getIssuer.get(store.issuer_id) as BillingIssuerRow | undefined;
        if (!issuer || !isIssuerReady(issuer)) throw new Error('Emitentul companiei nu este activ și configurat complet.');
        if (existingWeek.get(externalId, periodStart, periodEnd)) throw new Error('Există deja o factură pentru acest magazin și această săptămână.');
        if (!Array.isArray(order.sourceOrders) || order.sourceOrders.length === 0) throw new Error('Factura nu conține comenzi sursă.');
        for (const source of order.sourceOrders) if (existingOrder.get(source.id)) throw new Error('Una dintre comenzile selectate a fost deja facturată.');
        const validated = validateInvoiceItems(connection, order.items);
        prepared.push({ order, storeId, externalId, periodStart, periodEnd, issuer, ...validated });
        if (!nextByIssuer.has(issuer.id)) nextByIssuer.set(issuer.id, issuer.next_invoice_number);
      }

      const created: Array<{
        invoiceId: number;
        invoiceNumber: string;
        invoiceSequence: number;
        totalAmount: number;
        storeExternalId: string;
        issuerId: number;
        issuerSettings: ReturnType<typeof issuerSnapshot>;
      }> = [];
      for (const row of prepared) {
        const sequence = nextByIssuer.get(row.issuer.id)!;
        if (!Number.isSafeInteger(sequence) || sequence <= 0) throw new Error('Contorul emitentului nu este valid.');
        const reference = `${row.issuer.invoice_series}-${sequence}`;
        const snapshot = issuerSnapshot(row.issuer);
        const invoice = insertInvoice.run(row.storeId, reference, invoiceDate, row.totalAmount);
        const invoiceId = Number(invoice.lastInsertRowid);
        insertIdentity.run(invoiceId, row.issuer.id, row.issuer.invoice_series, sequence, reference, JSON.stringify(snapshot));
        for (const item of row.items) insertItem.run(invoiceId, item.productName, item.name_ro, item.variant_label, item.unit, item.quantity, item.unitPrice, item.totalPrice, item.productOrder, item.externalProductId, item.externalProductId);
        const batchId = Number(insertBatch.run(invoiceId, row.externalId, row.periodStart, row.periodEnd, requireText(row.order.sourceFingerprint, 'Amprenta sursei', 128)).lastInsertRowid);
        for (const source of row.order.sourceOrders) insertSource.run(batchId, requireText(source.id, 'ID comandă', 64), requireText(source.updatedAt, 'Actualizarea comenzii', 100));
        applyAvailableCreditToNewInvoice(connection, invoiceId);
        created.push({ invoiceId, invoiceNumber: reference, invoiceSequence: sequence, totalAmount: row.totalAmount, storeExternalId: row.externalId, issuerId: row.issuer.id, issuerSettings: snapshot });
        nextByIssuer.set(row.issuer.id, sequence + 1);
      }
      const updateCounter = connection.prepare('UPDATE billing_issuers SET next_invoice_number = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND next_invoice_number = ?');
      for (const [issuerId, next] of nextByIssuer) {
        const original = prepared.find((row) => row.issuer.id === issuerId)!.issuer.next_invoice_number;
        if (updateCounter.run(next, issuerId, original).changes !== 1) throw new Error('Contorul emitentului a fost modificat concurent. Reîncearcă emiterea.');
        connection.prepare(`INSERT INTO billing_audit_events (event_type, issuer_id, details) VALUES ('weekly_invoice_batch_issued', ?, ?)`)
          .run(issuerId, JSON.stringify({
            count: created.filter((invoice) => invoice.issuerId === issuerId).length,
            firstSequence: original,
            nextSequence: next,
            ...(auditContext ? { selection: auditContext } : {}),
          }));
      }
      return created;
    }

    const setting = connection.prepare("SELECT value FROM app_settings WHERE key = 'invoice_start_number'").get() as { value: string } | undefined;
    let currentNumber = Number.parseInt(setting?.value || '1', 10);
    if (!Number.isSafeInteger(currentNumber) || currentNumber <= 0) throw new Error('Contorul de facturi nu este valid.');
    const storeExists = connection.prepare('SELECT id FROM stores WHERE id = ? AND is_active = 1');
    const existingWeek = connection.prepare(`SELECT invoice_id FROM invoice_import_batches WHERE source = 'vrbaker' AND store_external_id = ? AND period_start = ? AND period_end = ?`);
    const existingOrder = connection.prepare('SELECT external_order_id FROM invoice_source_orders WHERE external_order_id = ?');
    const insertInvoice = connection.prepare("INSERT INTO invoices (store_id, invoice_number, invoice_date, total_amount, paid_amount, status) VALUES (?, ?, ?, ?, 0, 'unpaid')");
    const insertItem = connection.prepare('INSERT INTO invoice_items (invoice_id, product_name, product_name_ro, variant_label, unit, quantity, unit_price, total_price, product_order, external_product_id, finished_product_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT id FROM finished_products WHERE external_product_id = ? LIMIT 1))');
    const insertBatch = connection.prepare("INSERT INTO invoice_import_batches (invoice_id, source, store_external_id, period_start, period_end, source_fingerprint) VALUES (?, 'vrbaker', ?, ?, ?, ?)");
    const insertSource = connection.prepare('INSERT INTO invoice_source_orders (batch_id, external_order_id, external_updated_at) VALUES (?, ?, ?)');
    const created: Array<{ invoiceId: number; invoiceNumber: string; totalAmount: number; storeExternalId: string }> = [];
    for (const order of orders) {
      const storeId = requirePositiveInteger(order.storeId, 'Magazinul');
      const externalId = requireText(order.storeExternalId, 'ID-ul extern al magazinului', 64);
      const periodStart = requireIsoDate(order.periodStart, 'Începutul săptămânii');
      const periodEnd = requireIsoDate(order.periodEnd, 'Sfârșitul săptămânii');
      if (!storeExists.get(storeId)) throw new Error('Magazinul facturat nu există sau este inactiv.');
      if (existingWeek.get(externalId, periodStart, periodEnd)) throw new Error('Există deja o factură pentru acest magazin și această săptămână.');
      if (!Array.isArray(order.sourceOrders) || order.sourceOrders.length === 0) throw new Error('Factura nu conține comenzi sursă.');
      for (const source of order.sourceOrders) if (existingOrder.get(source.id)) throw new Error('Una dintre comenzile selectate a fost deja facturată.');
      const { items, totalAmount } = validateInvoiceItems(connection, order.items);
      const invoiceNumber = String(currentNumber);
      const invoice = insertInvoice.run(storeId, invoiceNumber, invoiceDate, totalAmount);
      const invoiceId = Number(invoice.lastInsertRowid);
      for (const item of items) insertItem.run(invoiceId, item.productName, item.name_ro, item.variant_label, item.unit, item.quantity, item.unitPrice, item.totalPrice, item.productOrder, item.externalProductId, item.externalProductId);
      const batchId = Number(insertBatch.run(invoiceId, externalId, periodStart, periodEnd, requireText(order.sourceFingerprint, 'Amprenta sursei', 128)).lastInsertRowid);
      for (const source of order.sourceOrders) insertSource.run(batchId, requireText(source.id, 'ID comandă', 64), requireText(source.updatedAt, 'Actualizarea comenzii', 100));
      created.push({ invoiceId, invoiceNumber, totalAmount, storeExternalId: externalId });
      currentNumber += 1;
    }
    connection.prepare("INSERT INTO app_settings (key, value) VALUES ('invoice_start_number', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(currentNumber));
    return created;
  })();
}

export function recordCompanyPaymentTransaction(connection: SqliteDatabase, data: CompanyPaymentInput) {
  const hasIssuerSchema = Boolean(connection.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'billing_issuers'").get());
  if (hasIssuerSchema) return recordIssuerPaymentTransaction(connection, data);
  const companyId = requirePositiveInteger(data.companyId, 'Compania');
  const invoiceId = data.invoiceId === undefined
    ? undefined
    : requirePositiveInteger(data.invoiceId, 'Factura');
  const amount = requireFinitePositive(data.amount, 'Suma încasată');
  const paymentDate = requireIsoDate(data.paymentDate, 'Data plății');
  const method = requireText(data.method, 'Metoda de plată', 100);
  const bankName = optionalText(data.bankName, 'Numele băncii', 200);
  const notes = optionalText(data.notes, 'Observațiile plății');

  return connection.transaction(() => {
    const company = connection.prepare(
      'SELECT client_id, credit_balance FROM companies WHERE id = ? AND is_active = 1',
    ).get(companyId) as { client_id: number; credit_balance: number } | undefined;
    if (!company) throw new Error('Compania nu există sau este inactivă.');
    const currentCredit = requireFiniteNonNegative(company.credit_balance ?? 0, 'Soldul de credit al companiei');

    let remaining = amount;
    const allocations: Array<{ invoiceId: number | null; amount: number }> = [];
    const insertPayment = connection.prepare(`
      INSERT INTO payments (client_id, company_id, invoice_id, amount, payment_date, method, bank_name, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const updateInvoice = connection.prepare(
      'UPDATE invoices SET paid_amount = ?, status = ? WHERE id = ?',
    );

    const allocateToInvoice = (invoice: InvoiceRow, allocationNotes: string | null) => {
      const total = requireFiniteNonNegative(invoice.total_amount, 'Totalul facturii');
      const paid = requireFiniteNonNegative(invoice.paid_amount, 'Suma achitată a facturii');
      if (paid > total + 0.01) throw new Error('Factura are o sumă achitată mai mare decât totalul.');
      const due = Math.max(0, total - paid);
      const allocated = Math.min(remaining, due);
      if (allocated <= 0) return;
      const newPaid = paid + allocated;
      const status = newPaid >= total - 0.01 ? 'paid' : 'partial';
      insertPayment.run(
        company.client_id,
        companyId,
        invoice.id,
        allocated,
        paymentDate,
        method,
        bankName,
        allocationNotes,
      );
      updateInvoice.run(newPaid, status, invoice.id);
      allocations.push({ invoiceId: invoice.id, amount: allocated });
      remaining -= allocated;
    };

    if (invoiceId) {
      const selected = connection.prepare(`
        SELECT i.id, i.total_amount, i.paid_amount
        FROM invoices i JOIN stores s ON s.id = i.store_id
        WHERE i.id = ? AND s.company_id = ?
      `).get(invoiceId, companyId) as InvoiceRow | undefined;
      if (!selected) throw new Error('Factura nu aparține companiei selectate.');
      allocateToInvoice(selected, notes);
    }

    if (remaining > 0) {
      const unpaid = connection.prepare(`
        SELECT i.id, i.total_amount, i.paid_amount
        FROM invoices i JOIN stores s ON s.id = i.store_id
        WHERE s.company_id = ? AND (i.total_amount - i.paid_amount) > 0.01
          AND (? IS NULL OR i.id != ?)
        ORDER BY i.invoice_date ASC, i.id ASC
      `).all(companyId, invoiceId || null, invoiceId || null) as InvoiceRow[];
      for (const invoice of unpaid) {
        if (remaining <= 0.000001) break;
        allocateToInvoice(
          invoice,
          notes ? `${notes} (Distribuire automată surplus)` : 'Distribuire automată surplus pe factură restantă',
        );
      }
    }

    if (remaining > 0.000001) {
      const creditNotes = notes
        ? `${notes} (Avans / Credit companie)`
        : 'Avans / Credit înregistrat în balanța companiei';
      insertPayment.run(
        company.client_id,
        companyId,
        null,
        remaining,
        paymentDate,
        method,
        bankName,
        creditNotes,
      );
      const newCredit = currentCredit + remaining;
      connection.prepare('UPDATE companies SET credit_balance = ? WHERE id = ?').run(newCredit, companyId);
      allocations.push({ invoiceId: null, amount: remaining });
      remaining = 0;
    }

    return { allocations };
  })();
}

export function updateInvoiceTransaction(
  connection: SqliteDatabase,
  invoiceIdInput: number,
  invoiceNumberInput: string,
  invoiceDateInput: string,
  itemsInput: InvoiceItemInput[],
) {
  ensureInvoiceProductColumns(connection);
  const invoiceId = requirePositiveInteger(invoiceIdInput, 'Factura');
  const invoiceNumber = requireText(invoiceNumberInput, 'Numărul facturii', 100);
  const invoiceDate = requireIsoDate(invoiceDateInput, 'Data facturii');

  return connection.transaction(() => {
    const imported = hasImportedInvoiceSource(connection, invoiceId);
    if (connection.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'credit_note_invoice_links'").get()) {
      const credited = connection.prepare(`SELECT 1 FROM credit_note_invoice_links link JOIN credit_notes cn ON cn.id = link.credit_note_id WHERE link.invoice_id = ? AND cn.status = 'issued' LIMIT 1`).get(invoiceId);
      const applied = connection.prepare('SELECT 1 FROM invoice_credit_applications WHERE invoice_id = ? AND reversed_at IS NULL LIMIT 1').get(invoiceId);
      if (credited || applied) throw new Error('Factura cu Credit Notes sau credit aplicat nu mai poate fi editată.');
    }
    const existing = connection.prepare(
      `SELECT i.invoice_number, i.invoice_date, i.total_amount, i.paid_amount, i.status, i.vat_rate_percent, s.company_id
       FROM invoices i JOIN stores s ON s.id = i.store_id WHERE i.id = ?`,
    ).get(invoiceId) as { invoice_number: string; invoice_date: string; total_amount: number; paid_amount: number; status: string; vat_rate_percent: number | null; company_id: number } | undefined;
    if (!existing) throw new Error('Factura nu există.');
    if (existing.status === 'cancelled') throw new Error('O factură anulată nu poate fi modificată.');

    const previousItems = connection.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id').all(invoiceId) as Array<{
      id: number; product_name: string; quantity: number; unit_price: number; total_price: number;
      product_name_ro?:string|null;variant_label?:string|null;unit?:string|null;product_order?:number|null;external_product_id?:string|null;
    }>;
    let importedItems: Array<{ id: number; quantity: number; unitPrice: number; totalPrice: number }> = [];
    if (!Array.isArray(itemsInput) || !itemsInput.length || itemsInput.length > 1000) {
      throw new Error('Factura trebuie să conțină între 1 și 1000 de poziții.');
    }
    let addedItems: ReturnType<typeof validateInvoiceItems>['items'] = [];
    if (imported) {
      const existingIds = new Set(previousItems.map((item) => item.id));
      const additions = itemsInput.filter((item) => item.id === undefined);
      if (additions.length) addedItems = validateInvoiceItems(connection, additions.map((item) => resolveAddedCatalogItem(connection, item))).items;
      importedItems = itemsInput.filter((item) => item.id !== undefined).map((item) => {
        const id = requirePositiveInteger(item.id, 'Poziția facturii');
        if (!existingIds.delete(id)) throw new Error('Poziție invalidă sau duplicată în factura importată.');
        const quantity = item.remove === true ? requireFiniteNonNegative(item.quantity, 'Cantitatea') : requireFinitePositive(item.quantity, 'Cantitatea');
        if (item.remove === true && quantity !== 0) throw new Error('Poate fi eliminată numai o poziție cu cantitate zero.');
        const unitPrice = requireFiniteNonNegative(item.unitPrice, 'Prețul unitar');
        const totalPrice = quantity * unitPrice;
        if (!Number.isFinite(totalPrice)) throw new Error('Totalul poziției nu este valid.');
        return { id, quantity, unitPrice, totalPrice };
      });
      if (existingIds.size) throw new Error('Păstrează pozițiile existente sau marchează explicit eliminarea lor cu cantitate zero.');
      if (!importedItems.some(item => item.quantity > 0) && !addedItems.length) throw new Error('Factura trebuie să păstreze cel puțin un produs.');
    }
    const validated = imported ? null : validateInvoiceItems(connection, itemsInput.map((item) =>
      item.productId !== undefined ? resolveAddedCatalogItem(connection, item) : item));
    const invoiceItems = imported ? [...importedItems, ...addedItems] : validated!.items;
    const vat = existing.vat_rate_percent === null ? null : calculateOneOffVat(
      invoiceItems.map(item => ({ quantity: item.quantity, unitPrice: item.unitPrice })),
      existing.vat_rate_percent as OneOffVatRate,
    );
    const totalAmount = vat?.totalAmount ?? (imported
      ? invoiceItems.reduce((sum, item) => sum + item.totalPrice, 0)
      : validated!.totalAmount);
    if (!Number.isFinite(totalAmount)) throw new Error('Totalul facturii nu este valid.');
    const paidAmount = requireFiniteNonNegative(existing.paid_amount, 'Suma achitată a facturii');
    if (paidAmount > totalAmount + 0.01) {
      throw new Error('Totalul facturii nu poate fi mai mic decât suma deja achitată.');
    }
    const sameItems=imported
      ? addedItems.length===0 && importedItems.every(item=>item.quantity>0&&previousItems.some(old=>old.id===item.id&&old.quantity===item.quantity&&old.unit_price===item.unitPrice&&old.total_price===item.totalPrice))
      : JSON.stringify(previousItems.map(item=>[item.product_name,item.product_name_ro||null,item.variant_label||null,item.unit||null,item.quantity,item.unit_price,item.total_price,item.product_order??null,item.external_product_id||null]).sort())===
        JSON.stringify(validated!.items.map(item=>[item.productName,item.name_ro||null,item.variant_label||null,item.unit||null,item.quantity,item.unitPrice,item.totalPrice,item.productOrder??null,item.externalProductId||null]).sort());
    // A save used to force migration/regeneration must not reissue line IDs,
    // invalidate a published PDF or create a new financial/document revision.
    if(existing.invoice_number===invoiceNumber&&existing.invoice_date===invoiceDate&&existing.total_amount===totalAmount&&sameItems) {
      return {invoiceId,totalAmount,paidAmount,status:existing.status};
    }
    const status = paidAmount <= 0.000001
      ? 'unpaid'
      : paidAmount >= totalAmount - 0.01 ? 'paid' : 'partial';
    const result = connection.prepare(`
      UPDATE invoices SET invoice_number = ?, invoice_date = ?, total_amount = ?, vat_net_amount = ?, vat_amount = ?, status = ?
      WHERE id = ?
    `).run(invoiceNumber, invoiceDate, totalAmount, vat?.netAmount ?? null, vat?.vatAmount ?? null, status, invoiceId);
    if (result.changes !== 1) throw new Error('Factura nu a putut fi actualizată.');

    if (imported) {
      const updateItem = connection.prepare('UPDATE invoice_items SET quantity = ?, unit_price = ?, total_price = ? WHERE id = ? AND invoice_id = ?');
      for (const item of importedItems) {
        if (item.quantity === 0) connection.prepare('DELETE FROM invoice_items WHERE id = ? AND invoice_id = ?').run(item.id, invoiceId);
        else updateItem.run(item.quantity, item.unitPrice, item.totalPrice, item.id, invoiceId);
      }
    } else {
      connection.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').run(invoiceId);
    }
    if (!imported || addedItems.length) {
      const insertItem = connection.prepare(`
        INSERT INTO invoice_items (invoice_id, product_name, product_name_ro, variant_label, unit, quantity, unit_price, total_price, product_order, external_product_id, finished_product_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT id FROM finished_products WHERE external_product_id = ? LIMIT 1))
      `);
      for (const item of imported ? addedItems : validated!.items) {
        insertItem.run(invoiceId, item.productName, item.name_ro, item.variant_label, item.unit, item.quantity, item.unitPrice, item.totalPrice, item.productOrder, item.externalProductId, item.externalProductId);
      }
    }
    invoiceStockDelta(connection,invoiceId,previousItems,invoiceStockRows(connection,invoiceId));
    if (connection.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'billing_audit_events'").get()) {
      const hasIdentities = connection.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'invoice_identities'").get();
      const identity = hasIdentities
        ? connection.prepare('SELECT issuer_id FROM invoice_identities WHERE invoice_id = ?').get(invoiceId) as { issuer_id: number } | undefined
        : undefined;
      const updatedItems = connection.prepare('SELECT id, product_name, quantity, unit_price, total_price FROM invoice_items WHERE invoice_id = ? ORDER BY id').all(invoiceId);
      connection.prepare("INSERT INTO billing_audit_events (event_type, issuer_id, company_id, invoice_id, details) VALUES ('invoice_updated', ?, ?, ?, ?)")
        .run(identity?.issuer_id ?? null, existing.company_id, invoiceId, JSON.stringify({
          imported, previousDate: existing.invoice_date, invoiceDate,
          previousTotal: existing.total_amount, totalAmount, paidAmount,
          previousItems, updatedItems,
        }));
    }
    return { invoiceId, totalAmount, paidAmount, status };
  })();
}

export function cancelInvoiceTransaction(connection: SqliteDatabase, invoiceIdInput: number, reasonInput: string) {
  const invoiceId = requirePositiveInteger(invoiceIdInput, 'Factura');
  const reason = requireText(reasonInput, 'Motivul anulării', 500);
  return connection.transaction(() => {
    const invoice = connection.prepare('SELECT paid_amount, status FROM invoices WHERE id = ?').get(invoiceId) as { paid_amount: number; status: string } | undefined;
    if (!invoice) throw new Error('Factura nu există.');
    if (invoice.status === 'cancelled') throw new Error('Factura este deja anulată.');
    const paymentCount = (connection.prepare('SELECT COUNT(*) AS count FROM payments WHERE invoice_id = ?').get(invoiceId) as { count: number }).count;
    if (requireFiniteNonNegative(invoice.paid_amount, 'Suma achitată a facturii') > 0.000001 || paymentCount > 0) {
      throw new Error('O factură cu plăți înregistrate nu poate fi anulată.');
    }
    if (connection.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'credit_note_invoice_links'").get()) {
      if (connection.prepare(`SELECT 1 FROM credit_note_invoice_links link JOIN credit_notes cn ON cn.id = link.credit_note_id WHERE link.invoice_id = ? AND cn.status = 'issued' LIMIT 1`).get(invoiceId)) {
        throw new Error('Factura are un Credit Note emis și nu poate fi anulată.');
      }
      if (connection.prepare('SELECT 1 FROM invoice_credit_applications WHERE invoice_id = ? AND reversed_at IS NULL LIMIT 1').get(invoiceId)) {
        throw new Error('Factura are credit aplicat și nu poate fi anulată.');
      }
    }
    changeInvoiceStockState(connection,invoiceId);
    const identity = connection.prepare('SELECT issuer_id FROM invoice_identities WHERE invoice_id = ?').get(invoiceId) as { issuer_id: number } | undefined;
    if (!identity) throw new Error('Identitatea emitentului facturii lipsește.');
    connection.prepare(`
      UPDATE invoices SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP, cancellation_reason = ? WHERE id = ?
    `).run(reason, invoiceId);
    connection.prepare(`INSERT INTO billing_audit_events (event_type, issuer_id, invoice_id, details) VALUES ('invoice_cancelled', ?, ?, ?)`)
      .run(identity.issuer_id, invoiceId, JSON.stringify({ reason }));
    return true;
  })();
}

export function getBillingTestMode(connection: SqliteDatabase) {
  const row = connection.prepare("SELECT value FROM app_settings WHERE key = 'billing_test_mode'").get() as { value: string } | undefined;
  return row?.value === '1';
}

export function setBillingTestModeTransaction(connection: SqliteDatabase, enabledInput: boolean, confirmationInput: string) {
  const enabled = enabledInput === true;
  const expected = enabled ? 'MOD TEST' : 'INCEP LIVE';
  const confirmation = requireText(confirmationInput, 'Confirmarea modului de facturare', 50).toLocaleUpperCase('ro-RO');
  if (confirmation !== expected) throw new Error(`Pentru confirmare scrie exact: ${expected}`);
  return connection.transaction(() => {
    connection.prepare(`
      INSERT INTO app_settings (key, value) VALUES ('billing_test_mode', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(enabled ? '1' : '0');
    connection.prepare("INSERT INTO billing_audit_events (event_type, details) VALUES ('billing_test_mode_changed', ?)")
      .run(JSON.stringify({ enabled }));
    return { enabled };
  })();
}

export function deleteInvoiceForTestingTransaction(connection: SqliteDatabase, invoiceIdInput: number, confirmationInput: string) {
  const invoiceId = requirePositiveInteger(invoiceIdInput, 'Factura');
  if (!getBillingTestMode(connection)) throw new Error('Ștergerea definitivă este disponibilă numai când Modul test facturare este activ.');

  return connection.transaction(() => {
    const invoice = connection.prepare(`
      SELECT i.id, i.invoice_number, i.paid_amount, i.pdf_path, s.company_id,
             ii.issuer_id, ii.series, ii.sequence_number, ii.reference
      FROM invoices i
      JOIN stores s ON s.id = i.store_id
      JOIN invoice_identities ii ON ii.invoice_id = i.id
      WHERE i.id = ?
    `).get(invoiceId) as {
      id: number; invoice_number: string; paid_amount: number; pdf_path: string | null; company_id: number;
      issuer_id: number; series: string; sequence_number: number | null; reference: string;
    } | undefined;
    if (!invoice) throw new Error('Factura nu există sau nu are identitate de emitent.');
    const confirmation = requireText(confirmationInput, 'Confirmarea ștergerii', 150).toLocaleUpperCase('ro-RO');
    const acceptedConfirmations = new Set([
      `STERGE ${invoice.invoice_number}`.toLocaleUpperCase('ro-RO'),
      `STERGE ${invoice.reference}`.toLocaleUpperCase('ro-RO'),
    ]);
    if (!acceptedConfirmations.has(confirmation)) {
      throw new Error(`Pentru confirmare scrie exact: STERGE ${invoice.invoice_number}`);
    }

    const affectedInvoiceIds = new Set<number>();
    const affectedCreditScopes = new Map<string, { companyId: number; issuerId: number }>();
    const rememberScope = (companyId: number, issuerId: number) => {
      affectedCreditScopes.set(`${companyId}:${issuerId}`, { companyId, issuerId });
    };
    let deletedCreditApplications = 0;

    const linkedCreditNotes = connection.prepare(`
      SELECT DISTINCT cn.id, cn.reference, cn.status, cn.issuer_id, cn.company_id,
             cn.series, cn.sequence_number, cn.pdf_path
      FROM credit_notes cn
      WHERE cn.id IN (
        SELECT credit_note_id FROM credit_note_invoice_links WHERE invoice_id = ?
        UNION
        SELECT credit_note_id FROM credit_note_items WHERE source_invoice_id = ?
      )
      ORDER BY cn.issuer_id, cn.sequence_number DESC, cn.id DESC
    `).all(invoiceId, invoiceId) as Array<{
      id: number; reference: string; status: string; issuer_id: number; company_id: number;
      series: string; sequence_number: number; pdf_path: string | null;
    }>;

    for (const note of linkedCreditNotes) {
      if (note.status === 'issued') {
        cancelCreditNoteTransaction(
          connection,
          note.id,
          `Ștergere definitivă scenariu de test pentru factura ${invoice.reference}`,
          true,
        );
      }

      const creditEntry = connection.prepare(`
        SELECT id FROM company_credit_entries
        WHERE source_type = 'credit_note' AND source_id = ?
      `).get(note.id) as { id: number } | undefined;
      if (creditEntry) {
        const applications = connection.prepare(
          'SELECT invoice_id FROM invoice_credit_applications WHERE credit_entry_id = ?',
        ).all(creditEntry.id) as Array<{ invoice_id: number }>;
        for (const application of applications) affectedInvoiceIds.add(application.invoice_id);
        deletedCreditApplications += connection.prepare(
          'DELETE FROM invoice_credit_applications WHERE credit_entry_id = ?',
        ).run(creditEntry.id).changes;
        connection.prepare('DELETE FROM company_credit_entries WHERE id = ?').run(creditEntry.id);
      }

      connection.prepare(`
        DELETE FROM finished_product_movements
        WHERE reference_id = ? AND reference_type IN ('credit_note', 'credit_note_cancellation')
      `).run(note.id);
      connection.prepare('DELETE FROM credit_note_items WHERE credit_note_id = ?').run(note.id);
      connection.prepare('DELETE FROM credit_note_invoice_links WHERE credit_note_id = ?').run(note.id);
      connection.prepare('DELETE FROM credit_notes WHERE id = ?').run(note.id);
      rememberScope(note.company_id, note.issuer_id);

      const laterCreditNote = connection.prepare(`
        SELECT 1 FROM credit_notes
        WHERE issuer_id = ? AND series = ? AND sequence_number > ? LIMIT 1
      `).get(note.issuer_id, note.series, note.sequence_number);
      const creditCounter = connection.prepare(
        'SELECT next_credit_note_number FROM billing_issuers WHERE id = ?',
      ).get(note.issuer_id) as { next_credit_note_number: number } | undefined;
      if (!laterCreditNote && creditCounter?.next_credit_note_number === note.sequence_number + 1) {
        connection.prepare(`
          UPDATE billing_issuers SET next_credit_note_number = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND next_credit_note_number = ?
        `).run(note.sequence_number, note.issuer_id, creditCounter.next_credit_note_number);
      }
    }

    const directApplications = connection.prepare(`
      SELECT app.id, app.credit_entry_id, app.amount, app.reversed_at,
             entry.company_id, entry.issuer_id, entry.status AS entry_status
      FROM invoice_credit_applications app
      JOIN company_credit_entries entry ON entry.id = app.credit_entry_id
      WHERE app.invoice_id = ?
    `).all(invoiceId) as Array<{
      id: number; credit_entry_id: number; amount: number; reversed_at: string | null;
      company_id: number; issuer_id: number; entry_status: string;
    }>;
    for (const application of directApplications) {
      if (!application.reversed_at) {
        if (application.entry_status !== 'active') {
          throw new Error('Aplicarea creditului facturii este inconsistentă și nu poate fi ștearsă în siguranță.');
        }
        connection.prepare(
          'UPDATE company_credit_entries SET available_amount = available_amount + ? WHERE id = ?',
        ).run(application.amount, application.credit_entry_id);
      }
      rememberScope(application.company_id, application.issuer_id);
      connection.prepare('DELETE FROM invoice_credit_applications WHERE id = ?').run(application.id);
      deletedCreditApplications += 1;
    }

    const payments = connection.prepare(
      'SELECT id FROM payments WHERE invoice_id = ?',
    ).all(invoiceId) as Array<{ id: number }>;
    for (const payment of payments) {
      const paymentCredit = connection.prepare(`
        SELECT id, company_id, issuer_id FROM company_credit_entries
        WHERE source_type = 'payment_overpayment' AND source_id = ?
      `).get(payment.id) as { id: number; company_id: number; issuer_id: number } | undefined;
      if (paymentCredit) {
        const applications = connection.prepare(
          'SELECT invoice_id FROM invoice_credit_applications WHERE credit_entry_id = ?',
        ).all(paymentCredit.id) as Array<{ invoice_id: number }>;
        for (const application of applications) affectedInvoiceIds.add(application.invoice_id);
        deletedCreditApplications += connection.prepare(
          'DELETE FROM invoice_credit_applications WHERE credit_entry_id = ?',
        ).run(paymentCredit.id).changes;
        connection.prepare('DELETE FROM company_credit_entries WHERE id = ?').run(paymentCredit.id);
        rememberScope(paymentCredit.company_id, paymentCredit.issuer_id);
      }
    }
    const deletedPayments = connection.prepare('DELETE FROM payments WHERE invoice_id = ?').run(invoiceId).changes;
    const removedReplacementLinks = connection.prepare(
      'DELETE FROM invoice_replacements WHERE cancelled_invoice_id = ? OR replacement_invoice_id = ?',
    ).run(invoiceId, invoiceId).changes;

    for (const affectedInvoiceId of affectedInvoiceIds) {
      if (affectedInvoiceId !== invoiceId && connection.prepare('SELECT 1 FROM invoices WHERE id = ?').get(affectedInvoiceId)) {
        syncInvoiceFinancialStatus(connection, affectedInvoiceId);
      }
    }
    for (const scope of affectedCreditScopes.values()) {
      syncCompanyCreditBalance(connection, scope.companyId, scope.issuerId);
    }

    const laterIdentity = invoice.sequence_number === null ? true : Boolean(connection.prepare(`
      SELECT 1 FROM invoice_identities
      WHERE issuer_id = ? AND series = ? AND sequence_number > ? LIMIT 1
    `).get(invoice.issuer_id, invoice.series, invoice.sequence_number));
    const issuer = connection.prepare('SELECT next_invoice_number FROM billing_issuers WHERE id = ?').get(invoice.issuer_id) as { next_invoice_number: number } | undefined;
    const canRewind = invoice.sequence_number !== null && !laterIdentity && issuer?.next_invoice_number === invoice.sequence_number + 1;

    connection.prepare('UPDATE billing_audit_events SET invoice_id = NULL WHERE invoice_id = ?').run(invoiceId);
    connection.prepare('DELETE FROM invoice_import_batches WHERE invoice_id = ?').run(invoiceId);
    if (invoice.status!=='cancelled') changeInvoiceStockState(connection,invoiceId);
    connection.prepare('DELETE FROM pastry_invoice_stock WHERE invoice=?').run(invoiceId);
    connection.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').run(invoiceId);
    connection.prepare('DELETE FROM invoice_identities WHERE invoice_id = ?').run(invoiceId);
    if (connection.prepare('DELETE FROM invoices WHERE id = ?').run(invoiceId).changes !== 1) throw new Error('Factura de test nu a putut fi ștearsă.');
    if (canRewind) {
      connection.prepare('UPDATE billing_issuers SET next_invoice_number = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND next_invoice_number = ?')
        .run(invoice.sequence_number, invoice.issuer_id, issuer!.next_invoice_number);
    }
    connection.prepare("INSERT INTO billing_audit_events (event_type, issuer_id, company_id, details) VALUES ('test_invoice_deleted', ?, ?, ?)")
      .run(invoice.issuer_id, invoice.company_id, JSON.stringify({
        reference: invoice.reference,
        testMode: true,
        counterRewound: canRewind,
        pdfPath: invoice.pdf_path,
        deletedPayments,
        deletedCreditNotes: linkedCreditNotes.map((note) => note.reference),
        deletedCreditApplications,
        removedReplacementLinks,
      }));
    return {
      reference: invoice.reference,
      counterRewound: canRewind,
      pdfPath: invoice.pdf_path,
      deletedPayments,
      deletedCreditNotes: linkedCreditNotes.length,
      deletedCreditNoteReferences: linkedCreditNotes.map((note) => note.reference),
      deletedCreditApplications,
      removedReplacementLinks,
    };
  })();
}

export function updatePaymentTransaction(connection: SqliteDatabase, input: UpdatePaymentInput) {
  const paymentId = requirePositiveInteger(input.id, 'Încasarea');
  assertDriverCashPaymentMutable(connection,paymentId);
  const amount = requireMoneyPositive(input.amount, 'Suma încasată');
  const method = requireText(input.method, 'Metoda de plată', 20);
  if (method !== 'cash' && method !== 'transfer' && method !== 'card') throw new Error('Metoda de plată trebuie să fie cash, card sau transfer bancar.');
  const bankName = method === 'transfer' || (method === 'card' && input.bankName !== undefined) ? requireText(input.bankName, 'Banca', 100) : null;
  if (bankName && !['Barclays', 'Virgin', 'HSBC'].includes(bankName)) throw new Error('Banca trebuie să fie Barclays, Virgin sau HSBC.');
  const requestedDate = input.paymentDate === undefined ? undefined : requireIsoDate(input.paymentDate, 'Data plății');
  const reason = requireText(input.reason, 'Motivul modificării', 500);
  const operationId = requireText(input.operationId, 'Identificatorul modificării', 36).toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(operationId)) throw new Error('Identificatorul modificării nu este valid.');
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new Error('Versiunea încasării nu este validă. Reîncarcă profilul clientului.');
  const request = JSON.stringify({ paymentId, amount, method, bankName, requestedDate: requestedDate ?? null, reason, expectedRevision: input.expectedRevision });

  return connection.transaction(() => {
    const completed = connection.prepare(`SELECT details FROM billing_audit_events
      WHERE event_type = 'payment_updated' AND json_extract(details, '$.operationId') = ? LIMIT 1
    `).get(operationId) as { details: string } | undefined;
    if (completed) {
      const saved = JSON.parse(completed.details);
      if (saved.request !== request) throw new Error('Această modificare a fost deja salvată cu alte date. Redeschide editorul.');
      return saved.result as { id: number; amount: number; method: string; bankName: string | null; allocations: Array<{ invoiceId: number | null; amount: number }> };
    }
    const payment = connection.prepare(`
      SELECT id, company_id, invoice_id, issuer_id, amount, method, bank_name, payment_date
      FROM payments WHERE id = ?
    `).get(paymentId) as {
      id: number; company_id: number | null; invoice_id: number | null; issuer_id: number | null;
      amount: number; method: string; bank_name: string | null; payment_date: string;
    } | undefined;
    if (!payment || !payment.company_id || !payment.issuer_id) throw new Error('Încasarea nu există sau nu are companie și emitent asociate.');
    const revision = (connection.prepare(`SELECT COALESCE(MAX(id), 0) AS value FROM billing_audit_events
      WHERE event_type = 'payment_updated' AND json_extract(details, '$.paymentId') = ?
    `).get(paymentId) as { value: number }).value;
    if (revision !== input.expectedRevision) throw new Error('Încasarea a fost modificată între timp. Reîncarcă profilul clientului înainte să o editezi.');

    const paymentDate = requestedDate ?? payment.payment_date;
    let allocations: Array<{ invoiceId: number | null; amount: number }> = [{ invoiceId: payment.invoice_id, amount }];
    const sameAllocation = amount === payment.amount && method === payment.method;
    if (sameAllocation) {
      // Bank and date corrections preserve the original allocation.
      if (bankName !== payment.bank_name) connection.prepare('UPDATE payments SET bank_name = ? WHERE id = ?').run(bankName, paymentId);
    } else if (payment.invoice_id) {
      const identity = connection.prepare(`SELECT i.status, s.company_id, ii.issuer_id
        FROM invoices i JOIN stores s ON s.id = i.store_id
        JOIN invoice_identities ii ON ii.invoice_id = i.id WHERE i.id = ?
      `).get(payment.invoice_id) as { status: string; company_id: number; issuer_id: number } | undefined;
      if (!identity || identity.status === 'cancelled' || identity.company_id !== payment.company_id || identity.issuer_id !== payment.issuer_id) {
        throw new Error('Factura încasării este anulată sau nu mai aparține aceleiași companii și aceluiași emitent.');
      }
      const hasCreditNote = connection.prepare(`
        SELECT 1 FROM credit_note_invoice_links link JOIN credit_notes cn ON cn.id = link.credit_note_id
        WHERE link.invoice_id = ? AND cn.status = 'issued' LIMIT 1
      `).get(payment.invoice_id);
      const hasAppliedCredit = connection.prepare('SELECT 1 FROM invoice_credit_applications WHERE invoice_id = ? AND reversed_at IS NULL LIMIT 1').get(payment.invoice_id);
      if (hasCreditNote || hasAppliedCredit) throw new Error('Încasarea unei facturi cu Credit Note sau credit aplicat nu poate fi modificată direct.');
      const otherPayments = Number((connection.prepare('SELECT COALESCE(SUM(amount), 0) AS value FROM payments WHERE invoice_id = ? AND id != ?').get(payment.invoice_id, paymentId) as { value: number }).value);
      const financials = getInvoiceFinancials(connection, payment.invoice_id);
      if (Math.abs(financials.cashPaid - otherPayments - payment.amount) > EPSILON || otherPayments + payment.amount > financials.netAmount + EPSILON) {
        throw new Error('Alocările încasării nu corespund soldului facturii. Verifică istoricul înainte de modificare.');
      }
      // Keep the original allocation/ID, then distribute only the excess using
      // the same company-and-issuer rules as a newly recorded receipt.
      const allocated = Math.round(Math.min(amount, financials.netAmount - otherPayments) * 100) / 100;
      const surplus = Math.round((amount - allocated) * 100) / 100;
      connection.prepare('UPDATE payments SET amount = ?, method = ?, bank_name = ? WHERE id = ?').run(allocated, method, bankName, paymentId);
      connection.prepare('UPDATE invoices SET paid_amount = ? WHERE id = ?').run(Math.round((otherPayments + allocated) * 100) / 100, payment.invoice_id);
      syncInvoiceFinancialStatus(connection, payment.invoice_id);
      allocations = [{ invoiceId: payment.invoice_id, amount: allocated }];
      if (surplus > 0) {
        const distributed = recordIssuerPaymentTransaction(connection, {
          companyId: payment.company_id, issuerId: payment.issuer_id,
          amount: surplus, paymentDate, method, bankName: bankName ?? undefined,
          notes: `Corectare încasare #${paymentId}: ${reason}`,
        });
        allocations.push(...distributed.allocations);
      }
    } else {
      const entry = connection.prepare(`
        SELECT id, original_amount, available_amount, status FROM company_credit_entries
        WHERE source_type = 'payment_overpayment' AND source_id = ?
      `).get(paymentId) as { id: number; original_amount: number; available_amount: number; status: string } | undefined;
      if (!entry || entry.status !== 'active') throw new Error('Creditul asociat acestei încasări nu poate fi recalculat în siguranță.');
      const consumed = Math.max(0, Number(entry.original_amount) - Number(entry.available_amount));
      if (amount < consumed - EPSILON) throw new Error(`Suma nu poate fi mai mică de £${consumed.toFixed(2)}, deoarece această parte a creditului a fost deja folosită.`);
      connection.prepare('UPDATE payments SET amount = ?, method = ?, bank_name = ? WHERE id = ?').run(amount, method, bankName, paymentId);
      connection.prepare('UPDATE company_credit_entries SET original_amount = ?, available_amount = ? WHERE id = ?')
        .run(amount, Math.max(0, amount - consumed), entry.id);
      syncCompanyCreditBalance(connection, payment.company_id, payment.issuer_id);
    }

    connection.prepare('UPDATE payments SET payment_date = ? WHERE id = ?').run(paymentDate, paymentId);
    const result = { id: paymentId, amount, method, bankName, allocations };
    connection.prepare(`INSERT INTO billing_audit_events (event_type, issuer_id, company_id, invoice_id, details) VALUES ('payment_updated', ?, ?, ?, ?)`)
      .run(payment.issuer_id, payment.company_id, payment.invoice_id, JSON.stringify({
        paymentId,
        operationId,
        request,
        result,
        reason,
        before: { amount: payment.amount, method: payment.method, bankName: payment.bank_name, paymentDate: payment.payment_date },
        after: { amount, method, bankName, paymentDate },
      }));
    return result;
  })();
}

export function deletePaymentTransaction(connection: SqliteDatabase, input: DeletePaymentInput) {
  const paymentId = requirePositiveInteger(input?.id, 'Încasarea');
  assertDriverCashPaymentMutable(connection,paymentId);
  const reason = requireText(input?.reason, 'Motivul ștergerii', 500);
  const operationId = requireText(input?.operationId, 'Identificatorul ștergerii', 36).toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(operationId)) throw new Error('Identificatorul ștergerii nu este valid.');
  if (!Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision < 0) throw new Error('Versiunea încasării nu este validă. Reîncarcă istoricul.');
  const expectedAmount = requireMoneyPositive(input?.expectedAmount, 'Suma încasării');
  const request = JSON.stringify({ paymentId, reason, expectedRevision: input.expectedRevision, expectedAmount });

  return connection.transaction(() => {
    const completed = connection.prepare(`SELECT details FROM billing_audit_events
      WHERE event_type = 'payment_deleted' AND json_extract(details, '$.operationId') = ? LIMIT 1
    `).get(operationId) as { details: string } | undefined;
    if (completed) {
      const saved = JSON.parse(completed.details);
      if (saved.request !== request) throw new Error('Această ștergere a fost deja aplicată cu alte date. Reîncarcă istoricul.');
      return saved.result as { id: number; invoiceId: number | null; amount: number };
    }

    const payment = connection.prepare(`SELECT id, company_id, invoice_id, issuer_id,
      amount, method, bank_name, payment_date FROM payments WHERE id = ?`).get(paymentId) as {
      id: number; company_id: number | null; invoice_id: number | null; issuer_id: number | null;
      amount: number; method: string; bank_name: string | null; payment_date: string;
    } | undefined;
    if (!payment || !payment.company_id || !payment.issuer_id) throw new Error('Încasarea nu există sau nu poate fi ștearsă în siguranță.');
    const revision = (connection.prepare(`SELECT COALESCE(MAX(id), 0) AS value FROM billing_audit_events
      WHERE event_type IN ('payment_updated', 'payment_deleted') AND json_extract(details, '$.paymentId') = ?
    `).get(paymentId) as { value: number }).value;
    if (revision !== input.expectedRevision || Math.abs(payment.amount - expectedAmount) > EPSILON) {
      throw new Error('Încasarea s-a modificat între timp. Reîncarcă istoricul înainte de ștergere.');
    }

    if (payment.invoice_id) {
      const invoice = connection.prepare(`SELECT i.status, i.paid_amount, s.company_id, ii.issuer_id
        FROM invoices i JOIN stores s ON s.id = i.store_id
        JOIN invoice_identities ii ON ii.invoice_id = i.id WHERE i.id = ?`).get(payment.invoice_id) as {
        status: string; paid_amount: number; company_id: number; issuer_id: number;
      } | undefined;
      if (!invoice || invoice.status === 'cancelled' || invoice.company_id !== payment.company_id || invoice.issuer_id !== payment.issuer_id) {
        throw new Error('Factura nu mai aparține aceleiași companii și aceluiași emitent.');
      }
      const linkedCreditNote = connection.prepare(`SELECT 1 FROM credit_note_invoice_links link
        JOIN credit_notes cn ON cn.id = link.credit_note_id WHERE link.invoice_id = ? AND cn.status = 'issued' LIMIT 1`).get(payment.invoice_id);
      const appliedCredit = connection.prepare('SELECT 1 FROM invoice_credit_applications WHERE invoice_id = ? AND reversed_at IS NULL LIMIT 1').get(payment.invoice_id);
      if (linkedCreditNote || appliedCredit) throw new Error('Factura are Credit Note sau credit aplicat. Reversează operațiunile dependente înainte de ștergerea încasării.');
      const remainingPaid = Number((connection.prepare('SELECT COALESCE(SUM(amount), 0) AS value FROM payments WHERE invoice_id = ? AND id != ?').get(payment.invoice_id, paymentId) as { value: number }).value);
      if (Math.abs(invoice.paid_amount - remainingPaid - payment.amount) > EPSILON) {
        throw new Error('Încasările facturii nu corespund soldului salvat. Verifică istoricul înainte de ștergere.');
      }
      connection.prepare('DELETE FROM payments WHERE id = ?').run(paymentId);
      connection.prepare('UPDATE invoices SET paid_amount = ? WHERE id = ?').run(Math.round(remainingPaid * 100) / 100, payment.invoice_id);
      syncInvoiceFinancialStatus(connection, payment.invoice_id);
    } else {
      const credit = connection.prepare(`SELECT id, company_id, issuer_id, original_amount, available_amount, status
        FROM company_credit_entries WHERE source_type = 'payment_overpayment' AND source_id = ?`).get(paymentId) as {
        id: number; company_id: number; issuer_id: number; original_amount: number; available_amount: number; status: string;
      } | undefined;
      if (!credit || credit.status !== 'active' || credit.company_id !== payment.company_id || credit.issuer_id !== payment.issuer_id ||
          Math.abs(credit.original_amount - payment.amount) > EPSILON || Math.abs(credit.available_amount - credit.original_amount) > EPSILON) {
        throw new Error('Creditul din această încasare a fost utilizat sau nu poate fi verificat. Reversează întâi aplicările de credit.');
      }
      connection.prepare(`UPDATE company_credit_entries SET available_amount = 0, status = 'reversed',
        reversed_at = CURRENT_TIMESTAMP, reversal_reason = ? WHERE id = ?`).run(reason, credit.id);
      connection.prepare('DELETE FROM payments WHERE id = ?').run(paymentId);
      syncCompanyCreditBalance(connection, payment.company_id, payment.issuer_id);
    }

    const result = { id: paymentId, invoiceId: payment.invoice_id, amount: payment.amount };
    connection.prepare(`INSERT INTO billing_audit_events (event_type, issuer_id, company_id, invoice_id, details)
      VALUES ('payment_deleted', ?, ?, ?, ?)`).run(payment.issuer_id, payment.company_id, payment.invoice_id, JSON.stringify({
      paymentId, operationId, request, result, reason,
      before: { amount: payment.amount, method: payment.method, bankName: payment.bank_name,
        paymentDate: payment.payment_date },
    }));
    return result;
  })();
}

export function hasImportedInvoiceSource(connection: SqliteDatabase, invoiceId: number) {
  if (!connection.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='invoice_replacements'").get()) {
    return Boolean(connection.prepare('SELECT 1 FROM invoice_import_batches WHERE invoice_id=?').get(invoiceId));
  }
  return Boolean(connection.prepare(`WITH RECURSIVE lineage(id) AS (
    SELECT ? UNION ALL SELECT r.cancelled_invoice_id FROM invoice_replacements r JOIN lineage l ON r.replacement_invoice_id = l.id
  ) SELECT 1 FROM invoice_import_batches ib JOIN lineage l ON l.id = ib.invoice_id`).get(invoiceId));
}

function replaceCancelledInvoice(connection: SqliteDatabase, invoiceIdInput: number, invoiceDateInput: string, targetIssuerId?: number) {
  ensureInvoiceProductColumns(connection);
  const cancelledInvoiceId = requirePositiveInteger(invoiceIdInput, 'Factura anulată');
  const invoiceDate = requireIsoDate(invoiceDateInput, 'Data facturii');
  return connection.transaction(() => {
    const original = connection.prepare(`
      SELECT i.*, s.company_id, c.issuer_id
      FROM invoices i JOIN stores s ON s.id = i.store_id JOIN companies c ON c.id = s.company_id
      WHERE i.id = ?
    `).get(cancelledInvoiceId) as { id: number; store_id: number; total_amount: number; status: string; company_id: number; issuer_id: number | null } | undefined;
    if (!original || original.status !== 'cancelled') throw new Error('Poate fi reemisă numai o factură anulată.');
    if (connection.prepare('SELECT 1 FROM invoice_replacements WHERE cancelled_invoice_id = ?').get(cancelledInvoiceId)) {
      throw new Error('Factura anulată are deja o factură înlocuitoare.');
    }
    if (targetIssuerId === undefined && !hasImportedInvoiceSource(connection, cancelledInvoiceId)) {
      throw new Error('Reemiterea automată este disponibilă numai pentru facturile săptămânale VR Baker.');
    }
    if (!targetIssuerId && !original.issuer_id) throw new Error('Compania nu are un emitent atribuit.');
    const issuer = connection.prepare('SELECT * FROM billing_issuers WHERE id = ?').get(targetIssuerId ?? original.issuer_id) as BillingIssuerRow | undefined;
    if (!issuer || !isIssuerReady(issuer)) throw new Error('Emitentul curent al companiei nu este configurat complet.');
    const sequence = issuer.next_invoice_number;
    if (!Number.isSafeInteger(sequence) || sequence <= 0) throw new Error('Contorul emitentului nu este valid.');
    const reference = `${issuer.invoice_series}-${sequence}`;
    const invoice = connection.prepare(`
      INSERT INTO invoices (store_id, invoice_number, invoice_date, total_amount, vat_rate_percent, vat_net_amount, vat_amount, paid_amount, status, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'unpaid', ?)
    `).run(original.store_id, reference, invoiceDate, original.total_amount,
      (original as any).vat_rate_percent, (original as any).vat_net_amount, (original as any).vat_amount,
      `Înlocuiește factura anulată #${cancelledInvoiceId}`);
    const replacementInvoiceId = Number(invoice.lastInsertRowid);
    const snapshot = issuerSnapshot(issuer);
    connection.prepare(`
      INSERT INTO invoice_identities (invoice_id, issuer_id, series, sequence_number, reference, issuer_snapshot_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(replacementInvoiceId, issuer.id, issuer.invoice_series, sequence, reference, JSON.stringify(snapshot));
    connection.prepare(`
      INSERT INTO invoice_items (invoice_id, product_name, product_name_ro, variant_label, unit, quantity, unit_price, total_price, product_order, external_product_id, finished_product_id)
      SELECT ?, product_name, product_name_ro, variant_label, unit, quantity, unit_price, total_price, product_order, external_product_id, finished_product_id
      FROM invoice_items WHERE invoice_id = ?
      ORDER BY CASE WHEN product_order IS NULL THEN 1 ELSE 0 END, product_order, id
    `).run(replacementInvoiceId, cancelledInvoiceId);
    connection.prepare('INSERT INTO invoice_replacements (cancelled_invoice_id, replacement_invoice_id) VALUES (?, ?)').run(cancelledInvoiceId, replacementInvoiceId);
    changeInvoiceStockState(connection,cancelledInvoiceId,replacementInvoiceId);
    applyAvailableCreditToNewInvoice(connection, replacementInvoiceId);
    if (connection.prepare('UPDATE billing_issuers SET next_invoice_number = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND next_invoice_number = ?').run(sequence + 1, issuer.id, sequence).changes !== 1) {
      throw new Error('Contorul emitentului a fost modificat concurent.');
    }
    connection.prepare(`INSERT INTO billing_audit_events (event_type, issuer_id, company_id, invoice_id, details) VALUES ('invoice_reissued', ?, ?, ?, ?)`)
      .run(issuer.id, original.company_id, replacementInvoiceId, JSON.stringify({ cancelledInvoiceId }));
    return { invoiceId: replacementInvoiceId, invoiceNumber: reference, invoiceDate, issuerId: issuer.id, issuerSettings: snapshot };
  })();
}

export function reissueCancelledWeeklyInvoiceTransaction(connection: SqliteDatabase, invoiceId: number, invoiceDate: string) {
  return replaceCancelledInvoice(connection, invoiceId, invoiceDate);
}

export function invoiceIssuerChangeBlock(connection: SqliteDatabase, invoiceId: number): string | null {
  const source = connection.prepare('SELECT status, paid_amount FROM invoices WHERE id = ?').get(invoiceId) as any;
  if (!source) return 'Factura nu există.';
  if (connection.prepare('SELECT 1 FROM invoice_replacements WHERE cancelled_invoice_id = ?').get(invoiceId)) return 'Factura are deja o înlocuitoare.';
  if (source.status === 'cancelled') return 'Factura este anulată.';
  if (source.paid_amount > 0 || connection.prepare('SELECT 1 FROM payments WHERE invoice_id = ?').get(invoiceId)) return 'Factura are plăți înregistrate. Nu transferăm încasări între societăți.';
  if (connection.prepare("SELECT 1 FROM credit_note_invoice_links l JOIN credit_notes n ON n.id = l.credit_note_id WHERE l.invoice_id = ? AND n.status = 'issued'").get(invoiceId)) return 'Factura are Credit Notes emise.';
  if (connection.prepare('SELECT 1 FROM invoice_credit_applications WHERE invoice_id = ? AND reversed_at IS NULL').get(invoiceId)) return 'Factura are credit aplicat.';
  return null;
}

export function changeInvoiceIssuerTransaction(connection: SqliteDatabase, input: InvoiceIssuerChangeInput) {
  const request = {
    invoiceId: requirePositiveInteger(input.invoiceId, 'Factura'),
    expectedReference: requireText(input.expectedReference, 'Referința facturii', 100),
    targetIssuerId: requirePositiveInteger(input.targetIssuerId, 'Emitentul'),
    invoiceDate: requireIsoDate(input.invoiceDate, 'Data facturii'),
    reason: requireText(input.reason, 'Motivul', 500),
    operationId: requireText(input.operationId, 'Identificatorul operației', 100),
  };
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(request.operationId)) throw new Error('Identificatorul operației este invalid.');
  return connection.transaction(() => {
    const prior = connection.prepare("SELECT details FROM billing_audit_events WHERE event_type = 'invoice_issuer_changed' AND json_extract(details, '$.request.operationId') = ?").get(request.operationId) as { details: string } | undefined;
    if (prior) {
      const saved = JSON.parse(prior.details);
      if (JSON.stringify(saved.request) !== JSON.stringify(request)) throw new Error('Identificatorul operației a fost utilizat cu alte date.');
      return saved.result as ReturnType<typeof replaceCancelledInvoice>;
    }
    const block = invoiceIssuerChangeBlock(connection, request.invoiceId);
    if (block) throw new Error(block);
    const identity = connection.prepare('SELECT issuer_id, reference FROM invoice_identities WHERE invoice_id = ?').get(request.invoiceId) as any;
    if (!identity || identity.reference !== request.expectedReference) throw new Error('Identitatea facturii s-a schimbat. Redeschide factura.');
    if (identity.issuer_id === request.targetIssuerId) throw new Error('Alege o societate emitentă diferită.');
    const issuer = connection.prepare('SELECT * FROM billing_issuers WHERE id = ?').get(request.targetIssuerId) as BillingIssuerRow | undefined;
    if (!issuer || !['goodness', 'vatra'].includes(issuer.code) || !isIssuerReady(issuer)) throw new Error('Emitentul nu este activ sau configurat complet.');
    const tax = connection.prepare('SELECT vat_rate_percent FROM invoices WHERE id = ?').get(request.invoiceId) as { vat_rate_percent: number | null };
    if (tax.vat_rate_percent === 20 && (!issuer.vat_registered || !issuer.vat_number)) throw new Error('Factura cu VAT 20% nu poate fi mutată la un emitent neînregistrat VAT.');
    cancelInvoiceTransaction(connection, request.invoiceId, request.reason);
    const result = replaceCancelledInvoice(connection, request.invoiceId, request.invoiceDate, request.targetIssuerId);
    connection.prepare("INSERT INTO billing_audit_events (event_type, issuer_id, invoice_id, details) VALUES ('invoice_issuer_changed', ?, ?, ?)")
      .run(request.targetIssuerId, result.invoiceId, JSON.stringify({ request, result, previousIssuerId: identity.issuer_id }));
    return result;
  }).immediate();
}
