import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProtectedVault } from '../protectedRegistry/types.ts';
import { orderProtectedCompanies } from '../../src/utils/protectedCompanyOrder.ts';
import { displayInvoices, invoiceAmounts, invoiceBalanceRows, protectedCompanyProfile } from '../protectedRegistry/companyProfile.ts';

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
  vault.invoices[0].items = [{ id: 'original' } as any];
  const before = structuredClone(vault);
  const read = () => protectedCompanyProfile(vault, 1, 'a');
  const first = read();
  assert.equal('items' in first.invoices[0], false);
  assert.deepEqual(invoiceBalanceRows(vault), vault.invoices.map(invoice => {
    const { companyId, companyKey, status, outstanding, localAssigned } = displayInvoices(vault).find(row => row.id === invoice.id)!;
    return { companyId, companyKey, status, outstanding, localAssigned };
  }));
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

test('protected payment, advance, credit and reversals reconcile with the profile and reject a changed recipient', async () => {
  // Exercise the service functions with a disposable vault. Only session/storage and routing are simulated.
  const { readFileSync } = await import('node:fs');
  const { default: ts } = await import('typescript');
  const { randomUUID } = await import('node:crypto');
  const { requirePositiveInteger, requireText } = await import('./businessValidation.ts');
  const source = ts.createSourceFile('service.ts', readFileSync(new URL('../protectedRegistry/service.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
  const names = ['companyKey', 'requireMoney', 'requireIsoDate', 'activeCreditApplied', 'availableCredit',
    'updateProtectedInvoiceStatus', 'getProtectedCompanyProfile', 'recordProtectedPayment', 'reverseProtectedPayment',
    'applyProtectedCredit', 'reverseProtectedCredit'];
  const functions = source.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ''));
  const code = ts.transpileModule(functions.map(node => node.getText(source)).join('\n').replaceAll('export ', ''),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let vault = createEmptyProtectedVault();
  let external = 'alpha';
  const companyKey = 'vrbaker:alpha';
  vault.assignments.push({ companyKey, companyName: 'Alpha', localCompanyId: 88, assignedAt: '' });
  const invoice = { companyId: 88, companyKey, issuerCode: 'goodness', invoiceDate: '2026-09-21',
    paidAmount: 0, creditedAmount: 0, status: 'unpaid', sequenceNumber: 1 };
  vault.invoices.push({ ...invoice, id: 'one', totalAmount: 20.25 } as any,
    { ...invoice, id: 'two', totalAmount: 10, sequenceNumber: 2 } as any,
    { ...invoice, id: 'other', issuerCode: 'vatra', totalAmount: 90 } as any);
  const deps = {
    requirePositiveInteger, requireText, randomUUID, protectedCompanyProfile, invoiceAmounts,
    db: { prepare: () => ({ get: () => ({ id: 1, supabase_company_id: external }) }) },
    freshSession: async () => ({ vault }),
    mutate: async (_sender: number, op: string, _event: string, apply: (copy: typeof vault, op: string) => void) => {
      const copy = structuredClone(vault);
      apply(copy, op);
      vault = copy;
      return vault;
    },
  };
  const service = new Function(...Object.keys(deps), code + '\nreturn {' + names.join(',') + '}')(...Object.values(deps));
  const read = () => service.getProtectedCompanyProfile(1, 1, companyKey);
  const payment = { companyKey, companyId: 1, issuerCode: 'goodness', paymentDate: '2026-09-21', method: 'cash', amount: 34.75 };
  await service.recordProtectedPayment(1, payment, 'pay');
  const paid = await read();
  assert.deepEqual(paid.invoices.map((row:any) => row.outstanding), [0, 0, 90]);
  assert.equal(paid.balances[0].available, 4.5);
  assert.equal(paid.payments.length, 3);
  const advance = paid.payments.find((row:any) => !row.invoiceId);
  await service.reverseProtectedPayment(1, paid.payments.find((row:any) => row.invoiceId === 'two').id, 'Test', 'undo');
  const { application } = await service.applyProtectedCredit(1, { invoiceId: 'two', amount: 4.5, reason: 'Test' }, 'apply');
  assert.equal((await read()).invoices[0].outstanding, 5.5);
  await assert.rejects(service.reverseProtectedPayment(1, advance.id, 'Test', 'invalid'), /utilizat/);
  await service.reverseProtectedCredit(1, application.id, 'Test', 'undo-credit');
  await service.reverseProtectedPayment(1, advance.id, 'Test', 'undo-advance');
  const final = await read();
  assert.equal(final.invoices[0].outstanding, 10);
  assert.equal(final.balances.length, 0);
  assert.equal(final.payments.filter((row:any) => !row.reversedAt).length, 1);
  external = 'beta';
  vault.assignments.push({ companyKey: 'vrbaker:beta', localCompanyId: 1, companyName: 'Beta', assignedAt: '' });
  const before = structuredClone(vault);
  await assert.rejects(service.recordProtectedPayment(1, payment, 'wrong-recipient'), /clientului/);
  assert.deepEqual(vault, before);
});

test('protected list and profile keep an assigned local balance separate from a linked client with the same number', () => {
  const vault = createEmptyProtectedVault();
  const client = { id: 1, name: 'A', companyKey: 'vrbaker:a', assigned: true };
  vault.assignments.push({ companyKey: 'local:1', localCompanyId: 1, companyName: 'Local', assignedAt: '' });
  vault.invoices.push({ id: 'one', companyId: 1, companyKey: 'local:1', status: 'unpaid', totalAmount: 13,
    paidAmount: 0, creditedAmount: 0, invoiceDate: '2026-09-21' } as any);
  for (const expected of [0, 13]) {
    const profile = protectedCompanyProfile(vault, client.id, client.companyKey);
    assert.equal(orderProtectedCompanies([client], invoiceBalanceRows(vault))[0].outstanding, expected);
    assert.equal(orderProtectedCompanies([client], displayInvoices(vault))[0].outstanding, expected);
    assert.equal(profile.invoices.reduce((sum, invoice) => sum + invoice.outstanding, 0), expected);
    vault.assignments.length = 0;
  }
});

test('protected reads replay stock once per vault and database, retry failures and enforce expiry', async (t) => {
  const { default: Database } = await import('better-sqlite3');
  const { initialSchema } = await import('./schema.ts');
  const { replayPastryStock } = await import('../protectedRegistry/pastryStock.ts');
  const databases = [new Database(':memory:'), new Database(':memory:')];
  t.after(() => databases.forEach(connection => connection.close()));
  for (const connection of databases) {
    connection.exec(initialSchema);
    connection.exec("INSERT INTO finished_products(name,external_product_id,current_stock) VALUES('Bread','bread',10)");
  }
  const { readFileSync } = await import('node:fs');
  const { default: ts } = await import('typescript');
  const source = ts.createSourceFile('service.ts', readFileSync(new URL('../protectedRegistry/service.ts', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
  const names = ['setSession', 'freshSession', 'getProtectedCompanyProfile', 'listProtectedInvoices'];
  const functions = source.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text ?? ''));
  const code = ts.transpileModule(functions.map(node => node.getText(source)).join('\n').replaceAll('export ', ''),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const sessions = new Map();
  let attempts = 0;
  let fail = false;
  const deps = {
    sessions, sessionTimers: new Map(), SESSION_MS: 60000, setTimeout: () => 0,
    lockProtectedRegistry: (id: number) => sessions.delete(id), getDeviceRole: () => 'writer',
    db: databases[0], replayPastryStock: (...args: Parameters<typeof replayPastryStock>) => {
      attempts++;
      if (fail) throw Error('stock');
      replayPastryStock(...args);
    },
    protectedCompanyProfile, invoiceBalanceRows, displayInvoices,
  };
  const service = new Function(...Object.keys(deps), code + '\nreturn {setSession, getProtectedCompanyProfile, listProtectedInvoices, replaceDb: next => { db = next; }}')( ...Object.values(deps));
  const vault = createEmptyProtectedVault();
  vault.invoices.push({ id: 'one', companyId: 1, companyKey: 'local:1', totalAmount: 9,
    paidAmount: 0, creditedAmount: 0, items: [{ id: 'line' }] } as any);
  vault.pastryMovements = [{ request: 'movement', product: 'bread', delta: 2 }];
  const session = { webContentsId: 1, vault, lastActivity: 0 };
  const read = () => service.getProtectedCompanyProfile(1, 1, 'local:1');
  service.setSession(session);
  assert.deepEqual(await service.listProtectedInvoices(1, 'balances'), invoiceBalanceRows(vault));
  assert.equal((await service.listProtectedInvoices(1))[0].items[0].id, 'line');
  assert.equal((await read()).invoices[0].outstanding, 9);
  assert.equal(attempts, 1);
  session.vault = structuredClone(vault);
  session.vault.invoices[0].paidAmount = 4;
  fail = true;
  await assert.rejects(read(), /stock/);
  fail = false;
  assert.equal((await read()).invoices[0].outstanding, 5);
  await read();
  assert.equal(attempts, 3);
  session.lastActivity = 0;
  await assert.rejects(read(), /expirat/);
  assert.equal(sessions.size, 0);
  service.setSession({ webContentsId: 1, vault: session.vault });
  assert.equal(attempts, 4);
  const stocks = () => databases.map(connection => connection.prepare('SELECT current_stock FROM finished_products').pluck().get());
  assert.deepEqual(stocks(), [8,10]);
  service.replaceDb(databases[1]);
  await read();
  await read();
  assert.deepEqual(stocks(), [8,8]);
  assert.equal(attempts, 5);
  service.replaceDb(databases[0]);
  await read();
  assert.equal(attempts, 6);
  assert.deepEqual(stocks(), [8,8]);
  for (const connection of databases) {
    assert.equal(connection.prepare('SELECT count(*) FROM pastry_cash_events').pluck().get(), 1);
  }
});

test('protected lists and draft preserve current credit, historical stores and issuer isolation', async () => {
  const { protectedCreditDraft, invoiceListRows, viewerCompanies } = await import('../protectedRegistry/companyProfile.ts');
  const vault = createEmptyProtectedVault();
  const invoice = { id: 'a', companyId: 2, companyKey: 'vrbaker:a', companyName: 'A', issuerCode: 'vatra',
    invoiceDate: '2026-01-01', totalAmount: 20, paidAmount: 2, creditedAmount: 3, storeId: 9,
    storeName: 'First', companySnapshot: {}, storeSnapshot: {}, items: [{ id: 'line' }] };
  vault.invoices.push(invoice as any, { ...invoice, id: 'b', companyKey: 'vrbaker:b', storeName: 'B' } as any,
    { ...invoice, id: 'c', storeName: 'Latest', status: 'cancelled' } as any);
  const item = { sourceInvoiceItemId: 'line', quantity: 1, totalPrice: 1.5 };
  vault.creditNotes.push({ status: 'issued', items: [item, item] } as any, { status: 'cancelled', items: [item] } as any);
  vault.creditApplications.push({ invoiceId: 'a', amount: 4 } as any, { invoiceId: 'a', amount: 5, reversedAt: 'date' } as any);
  const before = structuredClone(vault);
  const rows = protectedCreditDraft(vault, 1, 'vrbaker:a');
  assert.deepEqual(rows.map(row => [row.id, row.companyId, row.outstanding, row.creditApplied]), [['a', 1, 11, 4]]);
  assert.deepEqual(rows[0].items, [{ id: 'line', creditedQuantity: 2, creditedValue: 3 }]);
  assert.deepEqual(viewerCompanies(vault).map(row => row.stores[0].name), ['Latest', 'B']);
  assert.ok(invoiceListRows(vault).every(row => !('items' in row) && !('companySnapshot' in row)));
  assert.deepEqual(vault, before);
});
