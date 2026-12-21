interface RegistryCompany {
  id?: number;
  companyKey: string;
  name: string;
  assigned: boolean;
}

interface RegistryInvoice {
  companyId?: number;
  localAssigned?: boolean;
  companyKey: string;
  status: string;
  outstanding: number;
}

const names = new Intl.Collator('ro-RO', { sensitivity: 'base', numeric: true });

/** Use the authoritative invoice remainder, including already applied credits. */
export function orderProtectedCompanies<T extends RegistryCompany>(companies: T[], invoices: RegistryInvoice[]) {
  const totals = new Map<string, number>();
  const known = new Set(companies.map(company => company.companyKey));
  const linked = new Map(companies.filter(company => company.id && company.companyKey.startsWith('vrbaker:'))
    .map(company => [company.id, company.companyKey]));
  for (const invoice of invoices) {
    if (invoice.status === 'cancelled') continue;
    if (!Number.isFinite(invoice.outstanding) || invoice.outstanding < 0) {
      throw new Error('Soldurile clienților nu au putut fi citite. Reîncearcă încărcarea.');
    }
    // A local invoice can predate the link to the external client. Never
    // reassign a known company or combine different external keys by local id.
    const legacy = !invoice.localAssigned && invoice.companyId && invoice.companyKey === 'local:' + invoice.companyId && !known.has(invoice.companyKey);
    const key = legacy ? linked.get(invoice.companyId) ?? invoice.companyKey : invoice.companyKey;
    totals.set(key, (totals.get(key) || 0) + Math.round(invoice.outstanding * 100));
  }
  return companies.map(company => ({ ...company, outstanding: (totals.get(company.companyKey) || 0) / 100 }))
    .sort((a, b) => Number(b.assigned) - Number(a.assigned)
      || (a.assigned ? b.outstanding - a.outstanding : 0)
      || names.compare(a.name, b.name)
      || a.companyKey.localeCompare(b.companyKey));
}
