import type { ProtectedRegistryVault as Vault } from './types.ts';
import { protectedPaymentDisplay } from './paymentDisplay.ts';

function invoiceAmounts(vault: Vault) {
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
    // Edit, PDF and credit-note drafts read the original document by ID.
    invoices: displayInvoices(scoped).map(({ items: _items, companySnapshot: _company,
      storeSnapshot: _store, issuerSnapshot: _issuer, ...row }) => row),
    payments: protectedPaymentDisplay(scoped),
    balances: displayBalances(scoped),
    notes: displayNotes(scoped),
    applications: displayApplications(scoped).filter(row => row.companyKey === key),
  };
}
