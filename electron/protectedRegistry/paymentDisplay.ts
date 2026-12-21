import type { ProtectedRegistryVault } from './types.ts';

// Resolve historical recipients from the protected vault, never the normal ledger.
export function protectedPaymentDisplay(vault: ProtectedRegistryVault, id?: number) {
  const byId = new Map(vault.invoices.map(row => [row.id, row]));
  const assignments = new Map(vault.assignments.map(row => [row.companyKey, row]));
  const firstInvoice = new Map<string, ProtectedRegistryVault['invoices'][number]>();
  for (const row of vault.invoices) {
    if (!firstInvoice.has(row.companyKey)) firstInvoice.set(row.companyKey, row);
  }
  return vault.payments.flatMap(payment => {
    const linked = payment.invoiceId ? byId.get(payment.invoiceId) : undefined;
    const invoice = linked && linked.companyKey === payment.companyKey && linked.issuerCode === payment.issuerCode ? linked : undefined;
    const assignment = assignments.get(payment.companyKey);
    const historical = invoice || firstInvoice.get(payment.companyKey);
    const companyId = assignment?.localCompanyId ?? historical?.companyId;
    if (id !== undefined && companyId !== id) return [];
    return { ...payment, companyId,
      companyName: invoice?.companyName || assignment?.companyName || historical?.companyName || 'Companie istorică neidentificată',
      invoiceReference: invoice?.reference || null, storeName: invoice?.storeName || null };
  }).sort((a, b) => b.paymentDate.localeCompare(a.paymentDate) || b.createdAt.localeCompare(a.createdAt));
}
