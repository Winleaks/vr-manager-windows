import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProtectedVault } from '../protectedRegistry/types.ts';
import { protectedCompanyProfile } from '../protectedRegistry/companyProfile.ts';

test('protected profile keeps historical invoices, separates issuers and reflects payments and reversals without mutating the vault', () => {
  const vault = createEmptyProtectedVault();
  const a = { companyId: 1, companyKey: 'a', companyName: 'A', issuerCode: 'goodness' };
  const b = { companyId: 2, companyKey: 'b', companyName: 'B', issuerCode: 'vatra' };
  for (const owner of [a, b]) {
    const id = owner.companyKey;
    vault.assignments.push({ ...owner, localCompanyId: owner.companyId, assignedAt: '' });
    vault.invoices.push({ ...owner, id, reference: id, invoiceDate: '2026-01-01', sequenceNumber: 1,
      totalAmount: 20, paidAmount: 3, creditedAmount: 2 } as any);
    vault.payments.push({ ...owner, invoiceId: id, amount: 3, paymentDate: '', createdAt: '' } as any);
    vault.creditApplications.push({ ...owner, invoiceId: id, amount: 5, createdAt: '' } as any);
    vault.creditEntries.push({ ...owner, availableAmount: 6 } as any);
    vault.creditNotes.push({ ...owner, issueDate: '' } as any);
  }
  vault.invoices.push({ ...vault.invoices[0], id: 'old', companyKey: 'legacy', sequenceNumber: 0, status: 'cancelled' });
  vault.creditApplications.push({ ...vault.creditApplications[0], amount: 1, reversedAt: '2026-02-01' });
  vault.creditEntries.push({ ...vault.creditEntries[0], issuerCode: 'vatra', availableAmount: 1.25 });
  const before = structuredClone(vault);
  const read = () => protectedCompanyProfile(vault, 1, 'a');
  const first = read();
  assert.deepEqual(first.invoices.map(row => row.outstanding), [10, 0]);
  assert.deepEqual(first.balances.map(row => row.available), [6, 1.25]);
  assert.deepEqual(first.applications.map(row => row.invoiceReference), ['a', 'a']);
  assert.deepEqual(first.notes.map(row => row.companyId), [1]);
  assert.deepEqual(first.payments.map(row => row.companyId), [1]);
  assert.deepEqual(vault, before);
  vault.invoices[0].paidAmount += 10;
  vault.payments.push({ ...vault.payments[0], amount: 10 });
  assert.equal(read().invoices[0].outstanding, 0);
  assert.equal(read().payments.length, 2);
  vault.payments[2].reversedAt = '2026-02-01';
  vault.invoices[0].paidAmount -= 10;
  assert.equal(read().invoices[0].outstanding, 10);
  assert.equal(read().payments.filter(row => !row.reversedAt).length, 1);
});

test('a synchronized client keeps its balance when another client reuses the old local id', () => {
  const vault = createEmptyProtectedVault();
  for (const [key, oldId, total] of [['vrbaker:a', 8, 25], ['vrbaker:b', 1, 100]] as const) {
    const row = { companyKey: key, companyId: oldId, issuerCode: 'goodness', companyName: key };
    vault.assignments.push({ ...row, localCompanyId: oldId, assignedAt: '' });
    vault.invoices.push({ ...row, id: key, totalAmount: total, paidAmount: 5, creditedAmount: 0, invoiceDate: '' } as any);
    vault.payments.push({ ...row, invoiceId: key, amount: 5, createdAt: '', paymentDate: '' } as any);
    vault.creditEntries.push({ ...row, availableAmount: total / 10 } as any);
    vault.creditNotes.push({ ...row, issueDate: '' } as any);
    vault.creditApplications.push({ ...row, invoiceId: key, amount: 3, createdAt: '' } as any);
  }
  const before = structuredClone(vault);
  const profile = protectedCompanyProfile(vault, 1, 'vrbaker:a');
  for (const rows of Object.values(profile)) assert.deepEqual(rows.map(row => row.companyKey), ['vrbaker:a']);
  assert.equal(profile.invoices[0].outstanding, 17);
  assert.equal(profile.invoices[0].companyId, 1);
  assert.equal(profile.payments[0].companyId, 1);
  assert.equal(profile.balances[0].available, 2.5);
  assert.equal(profile.balances[0].companyId, 1);
  assert.deepEqual(vault, before);
});
