import { randomUUID } from 'node:crypto';
import type { ProtectedRegistryVault } from './types.ts';

// Executed only on a private candidate, under the Writer routing lock.
export function transferProtectedCredit(vault: ProtectedRegistryVault) {
  if (vault.vatraCreditTransferredAt) return;
  const createdAt = new Date().toISOString();
  const seen = new Set<string>();
  const sources = vault.creditEntries.filter(entry => entry.issuerCode === 'goodness');
  for (const entry of sources) {
    const amount = Math.round(entry.availableAmount * 100);
    if (!entry.id || !entry.companyKey || seen.has(entry.id) || !Number.isSafeInteger(amount)
      || amount < 0 || !Number.isFinite(entry.originalAmount) || amount > Math.round(entry.originalAmount * 100)
      || Math.abs(entry.availableAmount * 100 - amount) > 0.00001)
      throw Error('Creditul disponibil în registrul separat nu poate fi verificat.');
    seen.add(entry.id);
    if (!amount) continue;
    vault.creditEntries.push({
      id: randomUUID(), companyKey: entry.companyKey, issuerCode: 'vatra', sourceType: 'issuer_transfer',
      sourceId: entry.id, originalAmount: amount/100, availableAmount: amount/100, createdAt, testEntry: entry.testEntry,
    });
    entry.availableAmount = 0;
  }
  vault.vatraCreditTransferredAt = createdAt;
}
