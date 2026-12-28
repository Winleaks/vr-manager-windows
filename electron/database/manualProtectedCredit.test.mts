import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createEmptyProtectedVault } from '../protectedRegistry/types.ts';
import { protectedStatementReport } from '../protectedRegistry/statement.ts';
import { moveProtectedCredit } from '../protectedRegistry/vatraCredit.ts';

test('protected credit stays in the assigned company and mode, reverse only the unused amount', () => {
  const vault = createEmptyProtectedVault();
  const companyKey = 'local:1';
  const request = {companyKey,operationId:randomUUID(),from:'goodness' as const,amountPence:10000,balances:{goodness:10000,vatra:0}};
  assert.throws(()=>moveProtectedCredit(vault,request),/atribuit/);
  vault.assignments.push({companyKey,localCompanyId:1,companyName:'Example',assignedAt:new Date().toISOString()});
  for (const testEntry of [false,true]) vault.creditEntries.push({id:randomUUID(),companyKey,issuerCode:'goodness',
    sourceType:'payment_overpayment',sourceId:randomUUID(),originalAmount:100,availableAmount:100,createdAt:new Date().toISOString(),testEntry});
  moveProtectedCredit(vault,request);
  assert.throws(()=>moveProtectedCredit(vault,request),/deja/);
  assert.deepEqual(vault.creditEntries.map(e=>e.availableAmount),[100,0,100]);
  vault.creditEntries[2].availableAmount = 30;
  const back = {...request,operationId:randomUUID(),from:'vatra' as const,balances:{goodness:0,vatra:3000}};
  assert.throws(()=>moveProtectedCredit(vault,back),/depășește/);
  moveProtectedCredit(vault,{...back,amountPence:3000});
  const report = (issuerCode:'vatra'|'goodness') => protectedStatementReport(vault, {
    companyKey,issuerCode,from:'2020-01-01',to:'2099-01-01',storeInvoiceId:null,action:'open',
  });
  assert.equal(report('goodness').closing,70);
  assert.equal(report('vatra').closing,-70);
  assert.equal(report('vatra').rows.find(row => row.reference === 'Vatra to Goodness')?.debit,30);
  assert.deepEqual(vault.creditEntries.map(e=>[e.issuerCode,e.availableAmount]),[['goodness',100],['goodness',0],['vatra',0],['goodness',30]]);
});
