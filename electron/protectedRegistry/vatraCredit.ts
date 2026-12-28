import { allocateTransfer, type TransferRequest } from '../creditTransfer.ts';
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

export function moveProtectedCredit(vault: ProtectedRegistryVault, input: TransferRequest & {companyKey:string}) {
  const key = input.companyKey;
  if (!key || !vault.assignments.some(row => row.companyKey === key))
    throw Error('Clientul nu este atribuit registrului separat.');
  if (vault.creditEntries.some(row => row.transferId === input.operationId))
    throw Error('Transfer deja înregistrat.');
  const rows = vault.creditEntries.filter(row => row.companyKey === key && row.testEntry === (vault.mode === 'test'))
    .sort((a,b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .map(entry => ({ entry, issuer:entry.issuerCode, available:entry.availableAmount, original:entry.originalAmount }));
  const { to, parts } = allocateTransfer(input,rows);
  const createdAt = new Date().toISOString();
  for (const {row:{entry},used,left} of parts) {
    entry.availableAmount = left/100;
    vault.creditEntries.push({
      id: randomUUID(), companyKey:key, issuerCode:to, sourceType:'issuer_transfer', transferId:input.operationId,
      sourceId:entry.id, originalAmount:used/100, availableAmount:used/100, createdAt, testEntry:entry.testEntry,
    });
  }
}
