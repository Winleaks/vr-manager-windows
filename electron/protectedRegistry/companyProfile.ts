import type { ProtectedRegistryVault as Vault } from './types.ts';
import { protectedPaymentDisplay } from './paymentDisplay.ts';

export function invoiceAmounts(vault: Vault) {
  const assigned = new Set(vault.assignments.map(row => row.companyKey));
  const applied = new Map<string, number>();
  for (const row of vault.creditApplications) {
    if (!row.reversedAt) applied.set(row.invoiceId, (applied.get(row.invoiceId) ?? 0) + row.amount);
  }
  return (invoice: Vault['invoices'][number]) => {
    const appliedCredit = Math.round((applied.get(invoice.id) ?? 0) * 100) / 100;
    const outstanding = invoice.status === 'cancelled' ? 0 :
      Math.max(0, invoice.totalAmount - invoice.paidAmount - invoice.creditedAmount - appliedCredit);
    const localAssigned = invoice.companyKey.startsWith('local:') && assigned.has(invoice.companyKey);
    return { appliedCredit, outstanding, localAssigned };
  };
}

export function invoiceBalanceRows(vault: Vault) {
  const amounts = invoiceAmounts(vault);
  return vault.invoices.map(invoice => {
    const { companyId, companyKey, status } = invoice;
    const { outstanding, localAssigned } = amounts(invoice);
    return { companyId, companyKey, status, outstanding, localAssigned };
  });
}

export function displayInvoices(vault: Vault) {
  const amounts = invoiceAmounts(vault);
  return [...vault.invoices]
    .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.sequenceNumber - a.sequenceNumber)
    .map(invoice => ({ ...invoice, ...amounts(invoice) }));
}

// Lists, receipts and statements use IDs to access the complete document.
export function invoiceListRows(vault: Vault) {
  return displayInvoices(vault).map(({ items: _items, companySnapshot: _company,
    storeSnapshot: _store, issuerSnapshot: _issuer, ...row }) => row);
}

export function displayNotes(vault: Vault) {
  return [...vault.creditNotes].sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.sequenceNumber - a.sequenceNumber);
}

export function displayBalances(vault: Vault) {
  const entriesByCompany = new Map<string, Vault['creditEntries']>();
  for (const entry of vault.creditEntries) {
    const group = entriesByCompany.get(entry.companyKey) ?? [];
    group.push(entry);
    entriesByCompany.set(entry.companyKey, group);
  }
  return vault.assignments.flatMap(assignment =>
    (['goodness', 'vatra'] as const).map(issuerCode => {
      const entries = (entriesByCompany.get(assignment.companyKey) ?? []).filter(row => row.issuerCode === issuerCode);
      const available = Math.round(entries.reduce((sum, row) => sum + row.availableAmount, 0) * 100) / 100;
      return { companyKey: assignment.companyKey, companyId: assignment.localCompanyId,
        companyName: assignment.companyName, issuerCode, available, entries };
    })).filter(row => row.available > 0.005 || row.entries.length > 0);
}

export function displayApplications(vault: Vault) {
  const names = new Map(vault.assignments.map(row => [row.companyKey, row.companyName]));
  const references = new Map(vault.invoices.map(row => [row.id, row.reference]));
  for (const row of vault.invoices) {
    if (!names.get(row.companyKey)) names.set(row.companyKey, row.companyName);
  }
  return [...vault.creditApplications]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(row => ({ ...row, companyName: names.get(row.companyKey) || 'Companie istorică',
      invoiceReference: references.get(row.invoiceId) || '-' }));
}

// Local ids can differ between installations. The same external key is used by
// the list, statement and payment allocator. Keep unassigned legacy documents
// from before linking a local client, but never borrow another external key.
export function profileDocuments<T extends { companyId: number; companyKey: string }>(
  rows: T[], vault: Vault, id: number, key: string,
) {
  const assigned = new Set(vault.assignments.map(row => row.companyKey));
  return rows.filter(row => row.companyKey === key || (
    row.companyId === id && !row.companyKey.startsWith('vrbaker:') && !assigned.has(row.companyKey)
    && (!row.companyKey.startsWith('local:') || row.companyKey === 'local:' + id)
  )).map(row => row.companyId === id ? row : { ...row, companyId: id });
}

export function protectedCompanyProfile(vault: Vault, id: number, key: string) {
  const invoices = profileDocuments(vault.invoices, vault, id, key);
  const invoiceKeys = new Map(invoices.map(row => [row.id, row.companyKey]));
  const belongs = (row: {companyKey: string; invoiceId: string | null}) =>
    row.companyKey === key || (row.invoiceId !== null && invoiceKeys.get(row.invoiceId) === row.companyKey);
  const scoped = {
    ...vault, invoices,
    assignments: vault.assignments.filter(row => row.companyKey === key).map(row => ({ ...row, localCompanyId: id })),
    creditNotes: profileDocuments(vault.creditNotes, vault, id, key),
    payments: vault.payments.filter(belongs),
    creditEntries: vault.creditEntries.filter(row => row.companyKey === key),
    creditApplications: vault.creditApplications.filter(belongs),
  };
  return {
    invoices: invoiceListRows(scoped),
    payments: protectedPaymentDisplay(scoped),
    balances: displayBalances(scoped),
    notes: displayNotes(scoped),
    applications: displayApplications(scoped).filter(row => row.companyKey === key),
  };
}

export function protectedCreditDraft(vault: Vault, companyId?: number, key?: string) {
  const rows = companyId !== undefined && key
    ? profileDocuments(vault.invoices, vault, companyId, key) : vault.invoices;
  const invoices = rows.filter(row => (companyId === undefined || row.companyId === companyId)
    && row.status !== 'cancelled' && row.creditedAmount < row.totalAmount - 0.005);
  if (!invoices.length) return [];
  const amounts = invoiceAmounts(vault);
  const totals = new Map<string, { creditedQuantity: number; creditedValue: number }>();
  for (const note of vault.creditNotes) {
    if (note.status !== 'issued') continue;
    for (const item of note.items) {
      const total = totals.get(item.sourceInvoiceItemId) ?? { creditedQuantity: 0, creditedValue: 0 };
      total.creditedQuantity += item.quantity;
      total.creditedValue += item.totalPrice;
      totals.set(item.sourceInvoiceItemId, total);
    }
  }
  return invoices.map(invoice => {
    const { appliedCredit, outstanding } = amounts(invoice);
    return {
      ...invoice, creditApplied: appliedCredit, outstanding,
      items: invoice.items.map(item => ({
        ...item, ...(totals.get(item.id) ?? { creditedQuantity: 0, creditedValue: 0 }),
      })),
    };
  });
}

export function viewerCompanies(vault: Vault) {
  const assignments = new Map<string, Vault['assignments'][number]>();
  for (const row of vault.assignments) {
    if (!assignments.has(row.companyKey)) assignments.set(row.companyKey, row);
  }
  const groups = new Map<string, Vault['invoices']>();
  for (const row of vault.invoices) {
    const group = groups.get(row.companyKey) ?? [];
    group.push(row);
    groups.set(row.companyKey, group);
  }
  const keys = new Set([...assignments.keys(), ...groups.keys()]);
  return [...keys].map(key => {
    const assignment = assignments.get(key);
    const invoices = groups.get(key) ?? [];
    const last = invoices.at(-1);
    const stores = new Map(invoices.map(row => [row.storeId, { id: row.storeId, name: row.storeName, address: row.storeSnapshot.address }]));
    return { id: assignment?.localCompanyId ?? last?.companyId, companyKey: key, name: assignment?.companyName || last?.companyName || 'Companie istorică',
      address: last?.companySnapshot.address, stores: [...stores.values()], assigned: Boolean(assignment) };
  });
}
