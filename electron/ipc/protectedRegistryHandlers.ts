import { backupDb } from '../database/db.ts';
import { handleTrustedIpc } from './trustedHandler.ts';
import type { InvoiceIssuerChangeInput } from '../../src/shared/invoiceIssuerChange.ts';
import {
  getProtectedTransferPreview, transferProtectedInvoice, resumeProtectedTransfers,
  protectedStatementDocument,
  refreshProtectedViewer,
  cancelProtectedInvoice,
  changeProtectedInvoiceIssuer,
  getProtectedIssuerChangeOptions,
  getProtectedInvoiceForEdit,
  getProtectedInvoiceProducts,
  updateProtectedInvoice,
  printProtectedDocument,
  changeProtectedRegistryPin,
  rotateProtectedRecoveryKey,
  clearProtectedRegistryTestFinancialData,
  configureProtectedRegistry,
  createProtectedManualInvoice,
  createProtectedWeeklyInvoices,
  createProtectedWeeklyInvoicesByZone,
  createAllProtectedWeeklyInvoices,
  deleteProtectedTestInvoice,
  getProtectedManualInvoiceData,
  getProtectedRegistryOverview,
  getProtectedCompanyProfile,
  listProtectedInvoices,
  listProtectedPayments,
  listProtectedCreditNotes,
  listProtectedRegistryCompanies,
  lockProtectedRegistry,
  previewProtectedWeeklyInvoices,
  protectedRegistryStatus,
  protectedRegistrySyncStatus,
  retryProtectedRegistrySync,
  recordProtectedPayment,
  reissueProtectedInvoice,
  reverseProtectedPayment,
  getProtectedCreditNoteDraft,
  createProtectedCreditNote,
  cancelProtectedCreditNote,
  applyProtectedCredit, transferProtectedCompanyCredit,
  reverseProtectedCredit,
  getProtectedCreditBalances,
  listProtectedCreditApplications,
  openProtectedDocument,
  shareProtectedDocument,
  exportProtectedRegistryMonth,
  deleteProtectedTestCreditNote,
  recoverProtectedRegistry,
  setProtectedRegistryAssignment,
  setProtectedRegistryMode,
  scheduleProtectedBillingPublication,
  touchProtectedRegistrySession,
  unlockProtectedRegistry,
} from '../protectedRegistry/service.ts';

export function registerProtectedRegistryHandlers() {
  handleTrustedIpc('protectedRegistry:getTransferPreview', (event, id) => getProtectedTransferPreview(event.sender.id, id));
  handleTrustedIpc('protectedRegistry:transferInvoice', async (event, input) => {
    const result = await transferProtectedInvoice(event.sender.id, input);
    void backupDb();
    return result;
  });
  handleTrustedIpc('protectedRegistry:statementDocument', (event, input) => protectedStatementDocument(event.sender.id, input));
  let authenticating = false;
  async function authenticate<T>(operation: () => Promise<T>) {
    if (authenticating) throw Error('Se verifică deja accesul. Reîncearcă.');
    authenticating = true;
    try { return await operation(); } finally { authenticating = false; }
  }
  handleTrustedIpc('protectedRegistry:syncStatus', event => protectedRegistrySyncStatus(event.sender.id));
  handleTrustedIpc('protectedRegistry:retrySync', event => retryProtectedRegistrySync(event.sender.id));
  handleTrustedIpc('protectedRegistry:refreshViewer', event => refreshProtectedViewer(event.sender.id));
  handleTrustedIpc('protectedRegistry:getInvoiceForEdit', (event, id: string) => getProtectedInvoiceForEdit(event.sender.id, id));
  handleTrustedIpc('protectedRegistry:getInvoiceProducts', (event, id: string, verifyPrices: boolean) => getProtectedInvoiceProducts(event.sender.id, id, verifyPrices));
  handleTrustedIpc('protectedRegistry:updateInvoice', (event, input) => updateProtectedInvoice(event.sender.id, input));
  handleTrustedIpc('protectedRegistry:printDocument', (event, data) => printProtectedDocument(event.sender.id, data?.type, data?.id));
  handleTrustedIpc('protectedRegistry:getInvoiceIssuerChangeOptions', (event, invoiceId: string) => getProtectedIssuerChangeOptions(event.sender.id, invoiceId));
  handleTrustedIpc('protectedRegistry:changeInvoiceIssuer', (event, data: InvoiceIssuerChangeInput<string>) => changeProtectedInvoiceIssuer(event.sender.id, data));
  handleTrustedIpc('protectedRegistry:status', (event) => protectedRegistryStatus(event.sender.id));
  handleTrustedIpc('protectedRegistry:configure', (event, data) => authenticate(() => configureProtectedRegistry(event.sender.id, data?.pin, data?.pinConfirmation)));
  handleTrustedIpc('protectedRegistry:unlock', async (event, pin) => {
    const result = await authenticate(() => unlockProtectedRegistry(event.sender.id, pin));
    if (!result.readOnly && await resumeProtectedTransfers(event.sender.id)) void backupDb();
    scheduleProtectedBillingPublication();
    return result;
  });
  handleTrustedIpc('protectedRegistry:lock', (event) => lockProtectedRegistry(event.sender.id));
  handleTrustedIpc('protectedRegistry:touch', (event) => touchProtectedRegistrySession(event.sender.id));
  handleTrustedIpc('protectedRegistry:recover', (event, data) => authenticate(() => recoverProtectedRegistry(event.sender.id, data?.recoveryKey, data?.newPin, data?.newPinConfirmation)));
  handleTrustedIpc('protectedRegistry:changePin', (event, data) => authenticate(() => changeProtectedRegistryPin(event.sender.id, data?.currentPin, data?.newPin, data?.newPinConfirmation)));
  handleTrustedIpc('protectedRegistry:rotateRecoveryKey', (event, data) => authenticate(() => rotateProtectedRecoveryKey(event.sender.id, data?.currentPin, data?.confirmed)));
  handleTrustedIpc('protectedRegistry:getOverview', (event, data) => getProtectedRegistryOverview(event.sender.id, data?.from, data?.to));
  handleTrustedIpc('protectedRegistry:getCompanies', (event) => listProtectedRegistryCompanies(event.sender.id));
  handleTrustedIpc('protectedRegistry:setAssignment', async (event, data) => {
    const result = await setProtectedRegistryAssignment(event.sender.id, data?.companyId, data?.assigned, data?.operationId);
    scheduleProtectedBillingPublication();
    return result;
  });
  handleTrustedIpc('protectedRegistry:setMode', async (event, data) => {
    const result = await setProtectedRegistryMode(event.sender.id, data?.mode, data?.confirmation, data?.operationId);
    scheduleProtectedBillingPublication();
    return result;
  });
  handleTrustedIpc('protectedRegistry:clearTestFinancialData', (event, data) => clearProtectedRegistryTestFinancialData(event.sender.id, data?.confirmation, data?.operationId));
  handleTrustedIpc('protectedRegistry:previewWeekly', (event, startDate, endDate) => previewProtectedWeeklyInvoices(event.sender.id, startDate, endDate));
  handleTrustedIpc('protectedRegistry:createWeekly', (event, data) => createProtectedWeeklyInvoices(event.sender.id, data?.startDate, data?.endDate, data?.storeExternalIds, data?.operationId));
  handleTrustedIpc('protectedRegistry:createWeeklyByZone', (event, data) => createProtectedWeeklyInvoicesByZone(event.sender.id, data?.startDate, data?.endDate, data?.zoneId ?? null, data?.operationId));
  handleTrustedIpc('protectedRegistry:createAllWeekly', (event, data) => createAllProtectedWeeklyInvoices(event.sender.id, data?.startDate, data?.endDate, data?.operationId));
  handleTrustedIpc('protectedRegistry:getManualData', (event) => getProtectedManualInvoiceData(event.sender.id));
  handleTrustedIpc('protectedRegistry:createManualInvoice', (event, data) => createProtectedManualInvoice(event.sender.id, data, data?.operationId));
  handleTrustedIpc('protectedRegistry:getCompanyProfile', (event, id, key) => getProtectedCompanyProfile(event.sender.id, id, key));
  handleTrustedIpc('protectedRegistry:getInvoices', (event, mode) => listProtectedInvoices(event.sender.id, mode));
  handleTrustedIpc('protectedRegistry:cancelInvoice', (event, data) => cancelProtectedInvoice(event.sender.id, data?.invoiceId, data?.reason, data?.operationId));
  handleTrustedIpc('protectedRegistry:reissueInvoice', (event, data) => reissueProtectedInvoice(event.sender.id, data?.invoiceId, data?.operationId));
  handleTrustedIpc('protectedRegistry:deleteTestInvoice', (event, data) => deleteProtectedTestInvoice(event.sender.id, data?.invoiceId, data?.confirmation, data?.operationId));
  handleTrustedIpc('protectedRegistry:recordPayment', (event, data) => recordProtectedPayment(event.sender.id, data, data?.operationId));
  handleTrustedIpc('protectedRegistry:getPayments', (event) => listProtectedPayments(event.sender.id));
  handleTrustedIpc('protectedRegistry:reversePayment', (event, data) => reverseProtectedPayment(event.sender.id, data?.id, data?.reason, data?.operationId));
  handleTrustedIpc('protectedRegistry:getCreditNoteDraft', (event, companyId, key) => getProtectedCreditNoteDraft(event.sender.id, companyId, key));
  handleTrustedIpc('protectedRegistry:createCreditNote', (event, data) => createProtectedCreditNote(event.sender.id, data, data?.operationId));
  handleTrustedIpc('protectedRegistry:getCreditNotes', (event) => listProtectedCreditNotes(event.sender.id));
  handleTrustedIpc('protectedRegistry:cancelCreditNote', (event, data) => cancelProtectedCreditNote(event.sender.id, data?.id, data?.reason, data?.acknowledgeAccountingRisk, data?.operationId));
  handleTrustedIpc('protectedRegistry:deleteTestCreditNote', (event, data) => deleteProtectedTestCreditNote(event.sender.id, data?.id, data?.confirmation, data?.operationId));
  handleTrustedIpc('protectedRegistry:transferCredit', (event, data) => transferProtectedCompanyCredit(event.sender.id, data));
  handleTrustedIpc('protectedRegistry:applyCredit', (event, data) => applyProtectedCredit(event.sender.id, data, data?.operationId));
  handleTrustedIpc('protectedRegistry:reverseCredit', (event, data) => reverseProtectedCredit(event.sender.id, data?.id, data?.reason, data?.operationId));
  handleTrustedIpc('protectedRegistry:getCreditBalances', (event) => getProtectedCreditBalances(event.sender.id));
  handleTrustedIpc('protectedRegistry:getCreditApplications', (event) => listProtectedCreditApplications(event.sender.id));
  handleTrustedIpc('protectedRegistry:openDocument', (event, data) => openProtectedDocument(event.sender.id, data?.type, data?.id));
  handleTrustedIpc('protectedRegistry:shareDocument', (event, data) => shareProtectedDocument(event.sender.id, data?.type, data?.id));
  handleTrustedIpc('protectedRegistry:exportMonth', (event, month) => exportProtectedRegistryMonth(event.sender.id, month));
}
