import type { CustomerDebtReport } from '../src/shared/customerDebt';
import type {OfficeSnapshot,StockEntry,EditRequest} from '../src/shared/pastryDaily';
import type { SalesDayBook, SalesIssuer } from '../src/shared/salesDayBook';
import { contextBridge, ipcRenderer } from 'electron'
import type { DocumentSyncStatus } from '../src/shared/documentSyncTypes'
import type { SharedIssuerSettingsInput } from '../src/shared/sharedIssuerSettings'
import type { InvoiceIssuerChangeInput, InvoiceIssuerChangeOptions } from '../src/shared/invoiceIssuerChange'
import type { UpdatePaymentInput } from '../src/shared/paymentEdit'
import type { DeletePaymentInput } from '../src/shared/paymentDeletion'

type EventCallback = (...args: any[]) => void

function subscribe(channel: string, callback: EventCallback) {
  const listener = (_event: Electron.IpcRendererEvent, ...args: any[]) => callback(...args)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

export const desktopApi = {
  rawMaterials: {
    getAll: () => ipcRenderer.invoke('get-raw-materials'),
    add: (rm: any) => ipcRenderer.invoke('add-raw-material', rm),
    update: (id: number, rm: any) => ipcRenderer.invoke('update-raw-material', id, rm),
  },
  categories: {
    get: (type?: string) => ipcRenderer.invoke('get-categories', type),
    add: (name: string, type: string) => ipcRenderer.invoke('add-category', name, type),
    update: (id: number, name: string) => ipcRenderer.invoke('update-category', id, name),
    delete: (id: number) => ipcRenderer.invoke('delete-category', id),
  },
  finishedProducts: {
    getAll: () => ipcRenderer.invoke('get-finished-products'),
    getById: (id: number) => ipcRenderer.invoke('get-finished-product', id),
    refreshCatalog: (): Promise<boolean> => ipcRenderer.invoke('refresh-product-catalog'),
    syncFromVrBaker: () => ipcRenderer.invoke('sync-finished-products'),
  },
  recipes: {
    getByProductId: (productId: number) => ipcRenderer.invoke('get-recipe', productId),
    save: (productId: number, batchSize: number, notes: string, items: any[]) =>
      ipcRenderer.invoke('save-recipe', productId, batchSize, notes, items),
  },
  productions: {
    getDashboardSummary: () => ipcRenderer.invoke('get-dashboard-summary'),
    pastryReport: (day:string):Promise<OfficeSnapshot> => ipcRenderer.invoke('get-pastry-report',day),
    acknowledgePastry: (request:string):Promise<void> => ipcRenderer.invoke('acknowledge-pastry-result',request),
    pastryEdit: (entry:EditRequest):Promise<void> => ipcRenderer.invoke('edit-pastry-declaration',entry),
    pastryPost: (entry:StockEntry):Promise<void> => ipcRenderer.invoke('post-pastry-stock',entry),
    getAll: (day?: string) => ipcRenderer.invoke('get-productions', day),
    add: (productId: number, quantity: number, date: string, notes: string) =>
      ipcRenderer.invoke('add-production', productId, quantity, date, notes),
  },
  stockMovements: {
    getAll: (limit?: number) => ipcRenderer.invoke('get-stock-movements', limit),
    adjustStock: (rawMaterialId: number, newStock: number, reason: string) =>
      ipcRenderer.invoke('adjust-stock', rawMaterialId, newStock, reason),
  },
  system: {
    getPdfFonts: (): Promise<typeof import('../src/utils/fonts/fontData.mts')> => ipcRenderer.invoke('system:getPdfFonts'),
    rendererReady: () => ipcRenderer.invoke('system:rendererReady'),
    getAppVersion: () => ipcRenderer.invoke('system:getAppVersion'),
    saveFile: (options: { buffer: Uint8Array; defaultPath: string; filters: any[] }) =>
      ipcRenderer.invoke('save-file', options),
    savePdfAuto: (options: { buffer: Uint8Array; invoiceId: number }) =>
      ipcRenderer.invoke('save-pdf-auto', options),
    openPdfFile: (invoiceId: number) => ipcRenderer.invoke('open-pdf-file', invoiceId),
    shareInvoicePdf: (invoiceId: number) => ipcRenderer.invoke('share-invoice-pdf', invoiceId),
    printInvoicePdf: (invoiceId: number) => ipcRenderer.invoke('print-invoice-pdf', invoiceId),
    manualBackup: () => ipcRenderer.invoke('manual-backup'),
    restoreBackup: () => ipcRenderer.invoke('restore-backup'),
    getLastBackupTime: () => ipcRenderer.invoke('get-last-backup-time'),
    checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
    getUpdateState: () => ipcRenderer.invoke('get-update-state'),
    startUpdateDownload: () => ipcRenderer.invoke('start-update-download'),
    installUpdate: () => ipcRenderer.invoke('install-update'),
    onUpdateAvailable: (callback: EventCallback) => subscribe('update-available', callback),
    onUpdateProgress: (callback: EventCallback) => subscribe('update-progress', callback),
    onUpdateDownloaded: (callback: EventCallback) => subscribe('update-downloaded', callback),
    onUpdateError: (callback: EventCallback) => subscribe('update-error', callback),
    onUpdateStateChanged: (callback: EventCallback) => subscribe('update-state-changed', callback),
    onBackupCompleted: (callback: EventCallback) => subscribe('backup-completed', callback),
    onGoogleAuthUrl: (callback: EventCallback) => subscribe('google-auth-url', callback),
    getCloudStatus: () => ipcRenderer.invoke('get-cloud-status'),
    getDocumentSyncStatus: (): Promise<DocumentSyncStatus> => ipcRenderer.invoke('system:documentSyncStatus'),
    retryDocumentSync: (): Promise<DocumentSyncStatus> => ipcRenderer.invoke('system:retryDocumentSync'),
    connectGoogleDrive: () => ipcRenderer.invoke('connect-google-drive'),
    saveToCloud: () => ipcRenderer.invoke('save-to-cloud'),
    restoreFromCloud: (fileId?: string) => ipcRenderer.invoke('restore-from-cloud', fileId),
    disconnectCloud: () => ipcRenderer.invoke('disconnect-cloud'),
    uploadPdfToCloud: (invoiceId: number) => ipcRenderer.invoke('upload-pdf-to-cloud', invoiceId),
    reconcilePdfs: () => ipcRenderer.invoke('billing:reconcilePdfs'),
    getSyncStatus: () => ipcRenderer.invoke('get-sync-status'),
    getDeviceRole: () => ipcRenderer.invoke('get-device-role'),
    setDeviceRole: (role: 'writer' | 'viewer') => ipcRenderer.invoke('set-device-role', role),
    syncViewerNow: () => ipcRenderer.invoke('sync-viewer-now'),
    onDatabaseReplicaUpdated: (callback: EventCallback) => subscribe('database-replica-updated', callback),
  },
  drivers: {
    getAll: () => ipcRenderer.invoke('get-drivers'),
    create: (data: any) => ipcRenderer.invoke('create-driver', data),
    update: (data: any) => ipcRenderer.invoke('update-driver', data),
    toggleActive: (id: number, isActive: boolean) => ipcRenderer.invoke('toggle-driver', id, isActive),
  },
  employees: {
    getAll: () => ipcRenderer.invoke('get-employees'),
    create: (data: any) => ipcRenderer.invoke('create-employee', data),
    update: (data: any) => ipcRenderer.invoke('update-employee', data),
    toggleActive: (id: number, isActive: boolean) => ipcRenderer.invoke('toggle-employee', id, isActive),
  },
  driverTasks: {
    onChanged: (callback: () => void) => subscribe('driver-tasks-changed', callback),
    snapshot: (day?: string): Promise<import('../src/shared/driverTasks').TaskSnapshot> =>
      ipcRenderer.invoke('driver-tasks', {action: 'snapshot', day}),
    submit: (command: Exclude<import('../src/shared/driverTasks').TaskCommand, {action: 'snapshot'}>): Promise<{ok:true}> =>
      ipcRenderer.invoke('driver-tasks', command),
  },
  dailyCash: {
    getDriverCollectionsReport: (start: string, end: string, driverId: number): Promise<import('../src/shared/driverCollections').DriverCollectionsReport> => ipcRenderer.invoke('get-driver-collections-report', start, end, driverId),
    getDriverCashStatus: (previous?: string) => ipcRenderer.invoke('driver-cash-status', previous),
    correctDriverReceipt: (data: {rootId:string;amount:number;expectedRevision:number}) => ipcRenderer.invoke('driver-cash-correct',data),
    wakeDriverCashSync: () => ipcRenderer.invoke('driver-cash-wake'),
    resolveDriverCashReview: (operation:string,decision:'distinct'|'manual',cashId?:number) => ipcRenderer.invoke('driver-cash-review',operation,decision,cashId),
    retryDriverCashConflict: (operationId:string) => ipcRenderer.invoke('driver-cash-retry',operationId),
    discardRejectedDriverCashOffice: (rootId:string) => ipcRenderer.invoke('driver-cash-discard-rejected',rootId),
    syncDriverCash: () => ipcRenderer.invoke('driver-cash-sync'),
    getActiveDay: () => ipcRenderer.invoke('get-active-cash-day'),
    getTransactions: (dayId: number) => ipcRenderer.invoke('get-cash-transactions', dayId),
    addTransaction: (data: any) => ipcRenderer.invoke('add-cash-transaction', data),
    closeDay: (dayId: number) => ipcRenderer.invoke('close-cash-day', dayId),
    reopenDay: (dayId: number) => ipcRenderer.invoke('reopen-cash-day', dayId),
    initializeBalance: (dayId: number, actualBalance: number) =>
      ipcRenderer.invoke('initialize-cash-balance', dayId, actualBalance),
    updateReceipt: (data: { id: number; amount: number; reference_id: number | null; reference_name?: string; notes?: string | null; expectedRevision?: number }) =>
      ipcRenderer.invoke('update-cash-receipt', data),
    getTransactionsByDateRange: (startDate: string, endDate: string, category?: string) =>
      ipcRenderer.invoke('get-cash-transactions-by-date', startDate, endDate, category),
    getHistoricalZReports: (startDate: string, endDate: string) =>
      ipcRenderer.invoke('get-historical-z-reports', startDate, endDate),
    getDailyReport: (date: string, mode?: 'summary') => ipcRenderer.invoke('get-daily-cash-report', date, mode),
    prepareWhatsAppReport: (date: string) => ipcRenderer.invoke('prepare-daily-cash-whatsapp', date),
    deleteTransaction: (transactionId: number, expectedRevision?:number) =>
      ipcRenderer.invoke('delete-cash-transaction', transactionId, expectedRevision),
    onDayRolledOver: (callback: EventCallback) => subscribe('cash-day-rolled-over', callback),
    onDayRolloverError: (callback: EventCallback) => subscribe('cash-day-rollover-error', callback),
  },
  billing: {
    wakePublication: () => ipcRenderer.invoke('billing:wakePublication'),
    onVisibilityReady: (callback: () => void) => subscribe('billing-visibility-ready', callback),
    getSyncOverview: (): Promise<import('../src/shared/syncOverview').SyncOverview> => ipcRenderer.invoke('billing:syncOverview'),
    getPublicationStatus: () => ipcRenderer.invoke('billing:publicationStatus'),
    publishNow: () => ipcRenderer.invoke('billing:publishNow'),
    getInvoice: (invoiceId: number) => ipcRenderer.invoke('billing:getInvoice', invoiceId),
    getInvoiceProducts: (invoiceId: number, verifyPrices = true): Promise<import('./integrations/invoiceCatalogPricing').PricedInvoiceCatalogProduct[]> => ipcRenderer.invoke('billing:getInvoiceProducts', invoiceId, verifyPrices),
    getClients: () => ipcRenderer.invoke('billing:getClients'),
    createClient: (data: any) => ipcRenderer.invoke('billing:createClient', data),
    updateClient: (data: any) => ipcRenderer.invoke('billing:updateClient', data),
    getCompanies: (clientId: number) => ipcRenderer.invoke('billing:getCompanies', clientId),
    createCompany: (data: any) => ipcRenderer.invoke('billing:createCompany', data),
    updateCompany: (data: any) => ipcRenderer.invoke('billing:updateCompany', data),
    getStores: (companyId: number) => ipcRenderer.invoke('billing:getStores', companyId),
    createStore: (data: any) => ipcRenderer.invoke('billing:createStore', data),
    updateStore: (data: any) => ipcRenderer.invoke('billing:updateStore', data),
    getAllCompaniesAndStores: () => ipcRenderer.invoke('billing:getAllCompaniesAndStores'),
    getManualInvoiceCompanies: () => ipcRenderer.invoke('billing:getManualInvoiceCompanies'),
    getCompanyProfile: (companyId: number) => ipcRenderer.invoke('billing:getCompanyProfile', companyId),
    recordCompanyPayment: (data: any) => ipcRenderer.invoke('billing:recordCompanyPayment', data),
    updatePayment: (data: UpdatePaymentInput) => ipcRenderer.invoke('billing:updatePayment', data),
    deletePayment: (data: DeletePaymentInput) => ipcRenderer.invoke('billing:deletePayment', data),
    getInvoicePage: (filters: {page?: number; search?: string; status?: string; startDate?: string; endDate?: string; issuerId?: number}): Promise<{rows: any[]; total: number; page: number; pageSize: number}> => ipcRenderer.invoke('billing:getInvoicePage', filters),
    getInvoices: (startDate?: string, endDate?: string, issuerId?: number) =>
      ipcRenderer.invoke('billing:getInvoices', startDate, endDate, issuerId),
    createManualInvoice: (data: { storeId?: number; issuerId?: number; vatRatePercent?: 0 | 20; oneOffCustomer?: { name: string; address?: string; cui?: string; regCom?: string; phone?: string }; invoiceDate: string; items: Array<{ productId?: number; productName?: string; nameRo?: string; unit?: string; quantity: number; unitPrice: number }> }) =>
      ipcRenderer.invoke('billing:createManualInvoice', data),
    updateInvoice: (data: any) => ipcRenderer.invoke('billing:updateInvoice', data),
    cancelInvoice: (invoiceId: number, reason: string) => ipcRenderer.invoke('billing:cancelInvoice', { invoiceId, reason }),
    getTestMode: () => ipcRenderer.invoke('billing:getTestMode'),
    setTestMode: (enabled: boolean, confirmation: string) => ipcRenderer.invoke('billing:setTestMode', { enabled, confirmation }),
    deleteTestInvoice: (invoiceId: number, confirmation: string) => ipcRenderer.invoke('billing:deleteTestInvoice', { invoiceId, confirmation }),
    reissueCancelledInvoice: (invoiceId: number) => ipcRenderer.invoke('billing:reissueCancelledInvoice', invoiceId),
    getInvoiceIssuerChangeOptions: (invoiceId: number): Promise<InvoiceIssuerChangeOptions> => ipcRenderer.invoke('billing:getInvoiceIssuerChangeOptions', invoiceId),
    changeInvoiceIssuer: (input: InvoiceIssuerChangeInput): Promise<{ invoiceId: number; invoiceNumber: string }> => ipcRenderer.invoke('billing:changeInvoiceIssuer', input),
    getStats: (issuerId?: number, from?: string, to?: string) => ipcRenderer.invoke('billing:getStats', issuerId, from, to),
    getCustomerDebt: (code: SalesIssuer, from: string, to: string): Promise<CustomerDebtReport> =>
      ipcRenderer.invoke('billing:getCustomerDebt', code, from, to),
    getSalesDayBook: (code: SalesIssuer, from: string, to: string): Promise<SalesDayBook> =>
      ipcRenderer.invoke('billing:getSalesDayBook', code, from, to),
    getPaymentReport: (from: string, to: string) => ipcRenderer.invoke('billing:getPaymentReport', from, to),
    statementDocument: (companyId: number, issuerId: number, from: string, to: string, action: 'open' | 'print' | 'share') => ipcRenderer.invoke('billing:statementDocument', companyId, issuerId, from, to, action),
    getIssuers: () => ipcRenderer.invoke('billing:getIssuers'),
    updateIssuer: (data: any) => ipcRenderer.invoke('billing:updateIssuer', data),
    updateSharedIssuerSettings: (data: SharedIssuerSettingsInput) => ipcRenderer.invoke('billing:updateSharedIssuerSettings', data),
    assignCompanyIssuer: (companyId: number, issuerId: number | null) => ipcRenderer.invoke('billing:assignCompanyIssuer', { companyId, issuerId }),
    getCreditNoteDraft: (invoiceIds?: number[]) => ipcRenderer.invoke('billing:getCreditNoteDraft', invoiceIds),
    createCreditNote: (data: any) => ipcRenderer.invoke('billing:createCreditNote', data),
    getCreditNotes: (filters?: any) => ipcRenderer.invoke('billing:getCreditNotes', filters),
    getCreditNote: (id: number) => ipcRenderer.invoke('billing:getCreditNote', id),
    cancelCreditNote: (id: number, reason: string, acknowledgeAccountingRisk: boolean) => ipcRenderer.invoke('billing:cancelCreditNote', { id, reason, acknowledgeAccountingRisk }),
    transferCredit: (data: any) => ipcRenderer.invoke('billing:transferCredit', data),
    applyCompanyCredit: (data: any) => ipcRenderer.invoke('billing:applyCompanyCredit', data),
    reverseCreditApplication: (id: number, reason: string) => ipcRenderer.invoke('billing:reverseCreditApplication', { id, reason }),
    prepareCreditNotePdf: (id: number) => ipcRenderer.invoke('billing:prepareCreditNotePdf', id),
    openCreditNotePdf: (id: number) => ipcRenderer.invoke('billing:openCreditNotePdf', id),
    getSettings: () => ipcRenderer.invoke('billing:getSettings'),
    saveSettings: (data: any) => ipcRenderer.invoke('billing:saveSettings', data),
    getVrBakerStatus: () => ipcRenderer.invoke('billing:getVrBakerStatus'),
    configureVrBakerToken: (token: string) => ipcRenderer.invoke('billing:configureVrBakerToken', token),
    testVrBakerConnection: () => ipcRenderer.invoke('billing:testVrBakerConnection'),
    previewWeeklyInvoices: (startDate: string, endDate: string) =>
      ipcRenderer.invoke('billing:previewWeeklyInvoices', startDate, endDate),
    createWeeklyInvoices: (startDate: string, endDate: string, storeExternalIds: string[]) =>
      ipcRenderer.invoke('billing:createWeeklyInvoices', startDate, endDate, storeExternalIds),
    createWeeklyInvoicesByZone: (startDate: string, endDate: string, zoneId: string | null) =>
      ipcRenderer.invoke('billing:createWeeklyInvoicesByZone', startDate, endDate, zoneId),
    getProducts: () => ipcRenderer.invoke('billing:getProducts'),
    syncProducts: () => ipcRenderer.invoke('billing:syncProducts'),
    syncEntities: () => ipcRenderer.invoke('billing:syncEntities'),
  },
  protectedRegistry: {
    getTransferPreview: (id: string): Promise<{ invoice: import('./protectedRegistry/types').ProtectedInvoice; expectedVersion: string; appliedCredit: number; blockedReason: string | null; payments: import('./protectedRegistry/types').ProtectedPayment[]; invoiceDate: string }> => ipcRenderer.invoke('protectedRegistry:getTransferPreview', id),
    transferInvoice: (input: import('../src/shared/protectedTransfer').ProtectedTransferInput): Promise<import('../src/shared/protectedTransfer').ProtectedTransferResult> => ipcRenderer.invoke('protectedRegistry:transferInvoice', input),
    statementDocument: (input: import('../src/shared/protectedStatement').ProtectedStatementInput): Promise<{ success: boolean; cancelled?: boolean; error?: string }> => ipcRenderer.invoke('protectedRegistry:statementDocument', input),
    syncStatus: (): Promise<import('./protectedRegistry/outbox').ProtectedSyncStatus> => ipcRenderer.invoke('protectedRegistry:syncStatus'),
    retrySync: (): Promise<import('./protectedRegistry/outbox').ProtectedSyncStatus> => ipcRenderer.invoke('protectedRegistry:retrySync'),
    refreshViewer: (): Promise<{ success: boolean; revision: number }> => ipcRenderer.invoke('protectedRegistry:refreshViewer'),
    getInvoiceForEdit: (id: string): Promise<import('./protectedRegistry/types').ProtectedInvoice & { expectedVersion: string; blockedReason: string | null; appliedCredit: number }> => ipcRenderer.invoke('protectedRegistry:getInvoiceForEdit', id),
    getInvoiceProducts: (id: string, verifyPrices = true): Promise<import('./integrations/invoiceCatalogPricing').PricedInvoiceCatalogProduct[]> => ipcRenderer.invoke('protectedRegistry:getInvoiceProducts', id, verifyPrices),
    updateInvoice: (input: import('../src/shared/protectedInvoiceEdit').ProtectedInvoiceEditInput): Promise<{ success: true; invoice: import('./protectedRegistry/types').ProtectedInvoice; pdf: { success: boolean; pending?: boolean; error?: string } }> => ipcRenderer.invoke('protectedRegistry:updateInvoice', input),
    printDocument: (type: 'invoice' | 'credit-note', id: string) => ipcRenderer.invoke('protectedRegistry:printDocument', { type, id }),
    status: () => ipcRenderer.invoke('protectedRegistry:status'),
    configure: (pin: string, pinConfirmation: string) => ipcRenderer.invoke('protectedRegistry:configure', { pin, pinConfirmation }),
    unlock: (pin: string) => ipcRenderer.invoke('protectedRegistry:unlock', pin),
    lock: () => ipcRenderer.invoke('protectedRegistry:lock'),
    touch: () => ipcRenderer.invoke('protectedRegistry:touch'),
    recover: (recoveryKey: string, newPin: string, newPinConfirmation: string) => ipcRenderer.invoke('protectedRegistry:recover', { recoveryKey, newPin, newPinConfirmation }),
    changePin: (currentPin: string, newPin: string, newPinConfirmation: string) => ipcRenderer.invoke('protectedRegistry:changePin', { currentPin, newPin, newPinConfirmation }),
    rotateRecoveryKey: (currentPin: string, confirmed: boolean): Promise<{ success: true; recoveryKey: string }> => ipcRenderer.invoke('protectedRegistry:rotateRecoveryKey', { currentPin, confirmed }),
    getOverview: (from?: string, to?: string): Promise<import('./protectedRegistry/overview').ProtectedOverview> => ipcRenderer.invoke('protectedRegistry:getOverview', { from, to }),
    getCompanies: () => ipcRenderer.invoke('protectedRegistry:getCompanies'),
    setAssignment: (companyId: number, assigned: boolean, operationId: string) => ipcRenderer.invoke('protectedRegistry:setAssignment', { companyId, assigned, operationId }),
    setMode: (mode: 'test' | 'live', confirmation: string, operationId: string) => ipcRenderer.invoke('protectedRegistry:setMode', { mode, confirmation, operationId }),
    clearTestFinancialData: (confirmation: string, operationId: string) => ipcRenderer.invoke('protectedRegistry:clearTestFinancialData', { confirmation, operationId }),
    previewWeekly: (startDate: string, endDate: string) => ipcRenderer.invoke('protectedRegistry:previewWeekly', startDate, endDate),
    createWeekly: (startDate: string, endDate: string, storeExternalIds: string[], operationId: string) => ipcRenderer.invoke('protectedRegistry:createWeekly', { startDate, endDate, storeExternalIds, operationId }),
    createWeeklyByZone: (startDate: string, endDate: string, zoneId: string | null, operationId: string) => ipcRenderer.invoke('protectedRegistry:createWeeklyByZone', { startDate, endDate, zoneId, operationId }),
    createAllWeekly: (startDate: string, endDate: string, operationId: string) => ipcRenderer.invoke('protectedRegistry:createAllWeekly', { startDate, endDate, operationId }),
    getManualData: () => ipcRenderer.invoke('protectedRegistry:getManualData'),
    createManualInvoice: (data: any) => ipcRenderer.invoke('protectedRegistry:createManualInvoice', data),
    getCompanyProfile: (id: number, key: string) => ipcRenderer.invoke('protectedRegistry:getCompanyProfile', id, key),
    getInvoices: (mode?: 'balances' | 'list') => ipcRenderer.invoke('protectedRegistry:getInvoices', mode),
    cancelInvoice: (invoiceId: string, reason: string, operationId: string) => ipcRenderer.invoke('protectedRegistry:cancelInvoice', { invoiceId, reason, operationId }),
    reissueInvoice: (invoiceId: string, operationId: string) => ipcRenderer.invoke('protectedRegistry:reissueInvoice', { invoiceId, operationId }),
    getInvoiceIssuerChangeOptions: (invoiceId: string): Promise<InvoiceIssuerChangeOptions> => ipcRenderer.invoke('protectedRegistry:getInvoiceIssuerChangeOptions', invoiceId),
    changeInvoiceIssuer: (input: InvoiceIssuerChangeInput<string>): Promise<{ success: true; invoice: import('./protectedRegistry/types').ProtectedInvoice; pdf: { success: boolean; pending?: boolean; error?: string } }> => ipcRenderer.invoke('protectedRegistry:changeInvoiceIssuer', input),
    deleteTestInvoice: (invoiceId: string, confirmation: string, operationId: string) => ipcRenderer.invoke('protectedRegistry:deleteTestInvoice', { invoiceId, confirmation, operationId }),
    recordPayment: (data: any) => ipcRenderer.invoke('protectedRegistry:recordPayment', data),
    getPayments: () => ipcRenderer.invoke('protectedRegistry:getPayments'),
    reversePayment: (id: string, reason: string, operationId: string) => ipcRenderer.invoke('protectedRegistry:reversePayment', { id, reason, operationId }),
    getCreditNoteDraft: (companyId?: number, key?: string) => ipcRenderer.invoke('protectedRegistry:getCreditNoteDraft', companyId, key),
    createCreditNote: (data: any) => ipcRenderer.invoke('protectedRegistry:createCreditNote', data),
    getCreditNotes: () => ipcRenderer.invoke('protectedRegistry:getCreditNotes'),
    cancelCreditNote: (id: string, reason: string, acknowledgeAccountingRisk: boolean, operationId: string) => ipcRenderer.invoke('protectedRegistry:cancelCreditNote', { id, reason, acknowledgeAccountingRisk, operationId }),
    deleteTestCreditNote: (id: string, confirmation: string, operationId: string) => ipcRenderer.invoke('protectedRegistry:deleteTestCreditNote', { id, confirmation, operationId }),
    transferCredit: (data: any) => ipcRenderer.invoke('protectedRegistry:transferCredit', data),
    applyCredit: (data: any) => ipcRenderer.invoke('protectedRegistry:applyCredit', data),
    reverseCredit: (id: string, reason: string, operationId: string) => ipcRenderer.invoke('protectedRegistry:reverseCredit', { id, reason, operationId }),
    getCreditBalances: () => ipcRenderer.invoke('protectedRegistry:getCreditBalances'),
    getCreditApplications: () => ipcRenderer.invoke('protectedRegistry:getCreditApplications'),
    openDocument: (type: 'invoice' | 'credit-note', id: string) => ipcRenderer.invoke('protectedRegistry:openDocument', { type, id }),
    shareDocument: (type: 'invoice' | 'credit-note', id: string) => ipcRenderer.invoke('protectedRegistry:shareDocument', { type, id }),
    exportMonth: (month: string) => ipcRenderer.invoke('protectedRegistry:exportMonth', month),
  },
}

contextBridge.exposeInMainWorld('desktopApi', desktopApi)
