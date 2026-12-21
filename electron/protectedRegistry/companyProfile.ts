import type { ProtectedRegistryVault as Vault } from './types.ts';
import { protectedPaymentDisplay } from './paymentDisplay.ts';

export function displayInvoices(vault: Vault, id?: number) {
  const applied = new Map<string, number>();
  for (const row of vault.creditApplications) {
    if (!row.reversedAt) applied.set(row.invoiceId, (applied.get(row.invoiceId) ?? 0) + row.amount);
  }
  return vault.invoices.filter(row => id === undefined || row.companyId === id)
    .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.sequenceNumber - a.sequenceNumber)
    .map(invoice => {
      const appliedCredit = Math.round((applied.get(invoice.id) ?? 0) * 100) / 100;
      const outstanding = invoice.status === 'cancelled' ? 0 :
        Math.max(0, invoice.totalAmount - invoice.paidAmount - invoice.creditedAmount - appliedCredit);
      return { ...invoice, appliedCredit, outstanding };
    });
}

export function displayNotes(vault: Vault, id?: number) {
  return vault.creditNotes.filter(row => id === undefined || row.companyId === id).sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.sequenceNumber - a.sequenceNumber);
}

export function displayBalances(vault: Vault, id?: number) {
  const entriesByCompany = new Map<string, Vault['creditEntries']>();
  for (const entry of vault.creditEntries) {
    const group = entriesByCompany.get(entry.companyKey) ?? [];
    group.push(entry);
    entriesByCompany.set(entry.companyKey, group);
  }
  return vault.assignments.filter(row => id === undefined || row.localCompanyId === id).flatMap(assignment =>
    (['goodness', 'vatra'] as const).map(issuerCode => {
      const entries = (entriesByCompany.get(assignment.companyKey) ?? []).filter(row => row.issuerCode === issuerCode);
      const available = Math.round(entries.reduce((sum, row) => sum + row.availableAmount, 0) * 100) / 100;
      return { companyKey: assignment.companyKey, companyId: assignment.localCompanyId,
        companyName: assignment.companyName, issuerCode, available, entries };
    })).filter(row => row.available > 0.005 || row.entries.length > 0);
}

export function displayApplications(vault: Vault, key?: string) {
  const names = new Map(vault.assignments.map(row => [row.companyKey, row.companyName]));
  const references = new Map(vault.invoices.map(row => [row.id, row.reference]));
  for (const row of vault.invoices) {
    if (!names.get(row.companyKey)) names.set(row.companyKey, row.companyName);
  }
  return vault.creditApplications.filter(row => !key || row.companyKey === key)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(row => ({ ...row, companyName: names.get(row.companyKey) || 'Companie istorică',
      invoiceReference: references.get(row.invoiceId) || '-' }));
}

// Project one session snapshot. Never persist decrypted profile data or reuse it after a write.
export function protectedCompanyProfile(vault: Vault, id: number, key: string) {
  return {
    invoices: displayInvoices(vault, id),
    payments: protectedPaymentDisplay(vault, id),
    balances: displayBalances(vault, id),
    notes: displayNotes(vault, id),
    applications: displayApplications(vault, key),
  };
}
