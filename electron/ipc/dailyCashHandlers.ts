import { readRevision } from '../database/readRevision';
import {flushPastrySales} from '../integrations/pastryReport';
import { driverCollectionsReport } from '../database/driverCollections';
import {db} from '../database/db';
import { runTaskCommand } from '../integrations/driverTasks';
import { createVrBakerClient } from '../integrations/vrBakerIntegration';
import {sourceId,correctHubDriverCash,driverCashStatus,isDriverCashRunning,retryDriverCashConflict,resumeDriverCashSync,discardRejectedDriverCashOffice,resolveDriverCashReview,wakeDriverCashSync} from '../integrations/driverCashSync';
import { app, shell } from 'electron';
import { driverRepo } from '../database/repositories/driverRepo';
import { employeeRepo } from '../database/repositories/employeeRepo';
import { cashRepo } from '../database/repositories/cashRepo';
import { handleTrustedIpc } from './trustedHandler';
import { getDeviceRole } from '../device/deviceRole';
import { generateDailyCashPdf } from '../reports/dailyCashPdf';
import { saveDailyCashReportPdf } from '../reports/dailyCashDelivery';
import { buildWhatsAppLaunchTargets } from '../security/whatsapp';
import { openWindowsShareSheet } from '../reports/windowsShare';

export function registerDailyCashHandlers() {
  // Drivers
  handleTrustedIpc('get-drivers', () => {
    return driverRepo.getAll();
  });
  handleTrustedIpc('create-driver', (_e, data) => {
    return driverRepo.create(data.name, data.phone, data.car_details);
  });
  handleTrustedIpc('update-driver', (_e, data) => {
    return driverRepo.update(data.id, data.name, data.phone, data.car_details);
  });
  handleTrustedIpc('toggle-driver', (_e, id, isActive) => {
    return driverRepo.toggleActive(id, isActive);
  });

  // Employees
  handleTrustedIpc('get-employees', () => {
    return employeeRepo.getAll();
  });
  handleTrustedIpc('create-employee', (_e, data) => {
    return employeeRepo.create(data.name, data.role);
  });
  handleTrustedIpc('update-employee', (_e, data) => {
    return employeeRepo.update(data.id, data.name, data.role);
  });
  handleTrustedIpc('toggle-employee', (_e, id, isActive) => {
    return employeeRepo.toggleActive(id, isActive);
  });

  handleTrustedIpc('driver-tasks', (_e, command) => {
    const connection = db;
    return runTaskCommand(command, () => getDeviceRole() === 'writer' && connection === db, sourceId, createVrBakerClient);
  });
  handleTrustedIpc('driver-cash-status', (_, previous: unknown) => {
    const revision = readRevision(db);
    if (previous === revision) return { revision, unchanged: true, syncing: isDriverCashRunning() };
    return { ...driverCashStatus(), revision };
  });
  handleTrustedIpc('driver-cash-correct', (_e, data) => correctHubDriverCash(data.rootId,data.amount,data.expectedRevision));
  handleTrustedIpc('driver-cash-retry', (_e, operationId) => retryDriverCashConflict(operationId));
  handleTrustedIpc('driver-cash-discard-rejected',(_e,rootId)=>discardRejectedDriverCashOffice(rootId));
  handleTrustedIpc('driver-cash-wake',()=>wakeDriverCashSync());
  handleTrustedIpc('driver-cash-review',(_e,operation,decision,cashId)=>resolveDriverCashReview(operation,decision,cashId));
  handleTrustedIpc('driver-cash-sync', () => resumeDriverCashSync());

  handleTrustedIpc('get-driver-collections-report', (_e, start, end, driverId) => driverCollectionsReport(db, start, end, driverId));

  // Cash Transactions
  handleTrustedIpc('get-active-cash-day', () => {
    return cashRepo.getActiveDay(getDeviceRole() === 'writer');
  });
  handleTrustedIpc('get-cash-transactions', (_e, dayId) => {
    return cashRepo.getTransactions(dayId);
  });
  handleTrustedIpc('add-cash-transaction', (_e, data) => {
    const result=cashRepo.addTransaction(data);
    void flushPastrySales().catch(()=>{/* durable queue is retried on refresh */});
    return result;
  });
  handleTrustedIpc('close-cash-day', (_e, dayId) => {
    return cashRepo.closeDay(dayId);
  });
  handleTrustedIpc('reopen-cash-day', (_e, dayId) => {
    return cashRepo.reopenDay(dayId);
  });
  handleTrustedIpc('initialize-cash-balance', (_e, dayId, actualBalance) => {
    return cashRepo.initializeBalance(dayId, actualBalance);
  });
  handleTrustedIpc('update-cash-receipt', (_e, data) => {
    const linked = db.prepare('SELECT driver_cash_root FROM cash_transactions WHERE id=? AND driver_cash_root IS NOT NULL').get(data.id);
    if (linked) return correctHubDriverCash(data.id,data.amount,data.expectedRevision);
    return cashRepo.updateReceipt(data);
  });
  handleTrustedIpc('get-cash-transactions-by-date', (_e, startDate, endDate, category) => {
    return cashRepo.getTransactionsByDateRange(startDate, endDate, category);
  });
  handleTrustedIpc('get-historical-z-reports', (_e, startDate, endDate) => {
    return cashRepo.getHistoricalZReports(startDate, endDate);
  });
  handleTrustedIpc('get-daily-cash-report', (_e, date, mode) => {
    return mode === 'summary' ? cashRepo.getDailySummary(date) : cashRepo.getDailyReport(date);
  });
  handleTrustedIpc('prepare-daily-cash-whatsapp', async (_e, date) => {
    const report = cashRepo.getDailyReport(date);
    if (!report) throw new Error('Nu există o zi de casă pentru data selectată.');
    const targets = buildWhatsAppLaunchTargets();
    const pdf = generateDailyCashPdf(report);
    const filePath = saveDailyCashReportPdf(app.getPath('documents'), report.date, pdf);
    cashRepo.recordReportPrepared(report.dayId, report.balance);

    const sharedWithAttachment = await openWindowsShareSheet(filePath);
    if (sharedWithAttachment) {
      return { success: true, filePath, deliveryMethod: 'windows-share' };
    }

    shell.showItemInFolder(filePath);
    let usedWebFallback = false;
    try {
      await shell.openExternal(targets.appUrl);
    } catch {
      usedWebFallback = true;
      await shell.openExternal(targets.webUrl);
    }
    return { success: true, filePath, deliveryMethod: 'explorer-fallback', usedWebFallback };
  });
  handleTrustedIpc('delete-cash-transaction', (_e, transactionId,expectedRevision) => {
    const linked = db.prepare('SELECT r.revision AS driver_cash_revision FROM cash_transactions t JOIN driver_cash_receipts r ON r.root_id=t.driver_cash_root WHERE t.id=?').get(transactionId) as {driver_cash_revision:number}|undefined;
    if (linked) return correctHubDriverCash(transactionId,0,expectedRevision);
    const result=cashRepo.deleteTransaction(transactionId);
    void flushPastrySales().catch(()=>{/* durable queue is retried on refresh */});
    return result;
  });
}
