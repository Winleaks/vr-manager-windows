import { arialNormalBase64, arialBoldBase64 } from '../../src/utils/fonts/fontData.mts';
import { componentRuntime } from '../updater/componentRuntime';
import {invalidateProtectedPublicationReceipts} from '../protectedRegistry/service';
import {startDriverCashSync} from '../integrations/driverCashNotifications';
import { dialog, BrowserWindow, shell, app } from 'electron';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { db, createVerifiedSnapshot, restoreDb, lastBackupTime } from '../database/db';
import { applyPendingVatraDefault } from '../database/billingIssuers';
import { queueInvoiceDocument } from '../database/documentSyncQueue';
import { getCloudStatus, connectGoogleDrive, saveToCloud, restoreFromCloud, disconnectCloud, syncViewerFromCloud } from '../database/cloudSync';
import { handleTrustedIpc } from './trustedHandler';
import { getDeviceRole, getDeviceState, setDeviceRole, type DeviceRole } from '../device/deviceRole';
import {
  resolvePdfPath,
  toBoundedBuffer,
  toValidatedPdfBuffer,
  validateCloudFileId,
  validatePdfFilename,
} from '../security/fileValidation';
import { checkForUpdates, downloadUpdate, getUpdateState, installUpdate } from '../updater/updateCoordinator';
import * as billingRepo from '../database/repositories/billingRepo';
import { localClientDocumentDirectory } from '../reports/clientDocumentStorage';
import { openWindowsDocument } from '../reports/windowsDocuments';
import { getDocumentSyncStatus, retryPendingDocuments } from '../integrations/documentSync';

async function createAndSaveCloudSnapshot(isAutomatic = false) {
  const snapshotPath = path.join(app.getPath('temp'), `vr-hub-management-cloud-${randomUUID()}.db`);
  try {
    await createVerifiedSnapshot(snapshotPath);
    return await saveToCloud(isAutomatic, snapshotPath);
  } catch {
    return { success: false, error: 'Snapshotul pentru cloud nu a putut fi creat sau verificat.' };
  } finally {
    try { if (fs.existsSync(snapshotPath)) fs.unlinkSync(snapshotPath); } catch {}
  }
}

export function registerSystemHandlers() {
  handleTrustedIpc('system:getPdfFonts', () => ({ arialNormalBase64, arialBoldBase64 }));
  handleTrustedIpc('system:documentSyncStatus', () => getDocumentSyncStatus());
  handleTrustedIpc('system:retryDocumentSync', () => retryPendingDocuments());
  handleTrustedIpc('system:rendererReady', () => componentRuntime?.healthy());
  handleTrustedIpc('system:getAppVersion', () => {
    return componentRuntime?.version ?? app.getVersion();
  });

  handleTrustedIpc('save-file', async (event, options: { buffer: Uint8Array, defaultPath: string, filters: any[] }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    
    try {
      const { canceled, filePath } = await dialog.showSaveDialog(win!, {
        defaultPath: options.defaultPath,
        filters: options.filters
      });

      if (!canceled && filePath) {
        fs.writeFileSync(filePath, toBoundedBuffer(options.buffer));
        return { success: true, filePath };
      }
      return { success: false, canceled: true };
    } catch (err: any) {
      console.error('Eroare la salvare fisier:', err);
      return { success: false, error: err.message };
    }
  });

  const invoiceDocumentIdentity = (invoiceId: number) => {
    const invoice = billingRepo.getInvoiceById(invoiceId) as any;
    return {
      filename: validatePdfFilename(`Factura_${invoice.invoice_number}.pdf`),
      companyName: invoice.company_name,
      status: invoice.status,
      issuerCode: typeof invoice.issuer_code === 'string' && /^[a-z0-9-]{1,40}$/i.test(invoice.issuer_code)
        ? invoice.issuer_code.toLowerCase()
        : 'goodness',
    };
  };

  const resolveInvoicePdfFile = (invoiceId: number) => {
    const documentsPath = app.getPath('documents');
    const identity = invoiceDocumentIdentity(invoiceId);
    if (identity.status === 'cancelled') throw new Error('O factură anulată nu poate fi trimisă sau printată.');
    const facturiDir = localClientDocumentDirectory(documentsPath, identity.companyName, 'Facturi');
    const primaryPath = resolvePdfPath(facturiDir, identity.filename);
    const candidates = [
      primaryPath,
      resolvePdfPath(path.join(documentsPath, 'VR - Hub Management', 'Invoices', identity.issuerCode), identity.filename),
      resolvePdfPath(path.join(documentsPath, 'Facturi Vatra Romaneasca'), identity.filename),
    ];
    const filePath = candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    return { identity, filePath, primaryPath };
  };

  handleTrustedIpc('save-pdf-auto', async (_event, options: { buffer: Uint8Array, invoiceId: number }) => {
    try {
      const identity = invoiceDocumentIdentity(options.invoiceId);
      const facturiDir = localClientDocumentDirectory(app.getPath('documents'), identity.companyName, 'Facturi');
      if (!fs.existsSync(facturiDir)) {
        fs.mkdirSync(facturiDir, { recursive: true });
      }
      const filePath = resolvePdfPath(facturiDir, identity.filename);
      const temporaryPath = path.join(facturiDir, `.invoice-${randomUUID()}.tmp`);
      const previousPath = path.join(facturiDir, `.invoice-${randomUUID()}.previous`);
      let previousMoved = false;
      try {
        fs.writeFileSync(temporaryPath, toValidatedPdfBuffer(options.buffer));
        if (fs.existsSync(filePath)) {
          fs.renameSync(filePath, previousPath);
          previousMoved = true;
        }
        fs.renameSync(temporaryPath, filePath);
        if (previousMoved) fs.unlinkSync(previousPath);
        previousMoved = false;
      } catch (error) {
        if (!fs.existsSync(filePath) && previousMoved && fs.existsSync(previousPath)) fs.renameSync(previousPath, filePath);
        throw error;
      } finally {
        try { if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath); } catch {}
        try { if (fs.existsSync(previousPath)) fs.unlinkSync(previousPath); } catch {}
      }
      const legacyPath = resolvePdfPath(
        path.join(app.getPath('documents'), 'VR - Hub Management', 'Invoices', identity.issuerCode),
        identity.filename,
      );
      if (legacyPath !== filePath && fs.existsSync(legacyPath)) {
        try { fs.unlinkSync(legacyPath); } catch (error) { console.error('Legacy invoice PDF cleanup failed:', error); }
      }
      // Print/open/share can regenerate a PDF without changing invoice finances.
      // Writer still queues that document; Viewer remains strictly local-only.
      if (getDeviceRole() === 'writer') queueInvoiceDocument(db,options.invoiceId);
      return { success: true, filePath };
    } catch (err: any) {
      console.error('Eroare salvare auto:', err);
      return { success: false, error: err.message };
    }
  });

  handleTrustedIpc('open-pdf-file', async (_event, invoiceId: number) => {
    try {
      const documentsPath = app.getPath('documents');
      const identity = invoiceDocumentIdentity(invoiceId);
      const facturiDir = localClientDocumentDirectory(documentsPath, identity.companyName, 'Facturi');
      const filePath = resolvePdfPath(facturiDir, identity.filename);

      if (fs.existsSync(filePath)) {
        const error = await shell.openPath(filePath);
        if (error) return { success: false, error: `Factura nu a putut fi deschisă: ${error}` };
        return { success: true, filePath };
      }
      const legacyDirectories = [
        path.join(documentsPath, 'VR - Hub Management', 'Invoices', identity.issuerCode),
        path.join(documentsPath, 'Facturi Vatra Romaneasca'),
      ];
      for (const directory of legacyDirectories) {
        const legacyPath = resolvePdfPath(directory, identity.filename);
        if (fs.existsSync(legacyPath)) {
          const error = await shell.openPath(legacyPath);
          if (error) return { success: false, error: `Factura nu a putut fi deschisă: ${error}` };
          return { success: true, filePath: legacyPath, legacy: true };
        }
      }
      return { success: false, notFound: true, filePath };
    } catch (err: any) {
      console.error('Eroare la deschiderea PDF-ului:', err);
      return { success: false, error: err.message };
    }
  });

  handleTrustedIpc('share-invoice-pdf', async (_event, invoiceId: number) => {
    try {
      const document = resolveInvoicePdfFile(invoiceId);
      if (!document.filePath) return { success: false, notFound: true, error: 'PDF-ul facturii nu a fost găsit.' };
      if (process.platform !== 'win32') return { success: false, unsupported: true, error: 'Trimiterea este disponibilă doar în aplicația Windows.' };
      return await openWindowsDocument('share', document.filePath);
    } catch (error) {
      console.error('Invoice share failed:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Factura nu a putut fi trimisă.' };
    }
  });

  handleTrustedIpc('print-invoice-pdf', async (_event, invoiceId: number) => {
    try {
      const document = resolveInvoicePdfFile(invoiceId);
      if (!document.filePath) return { success: false, notFound: true, error: 'PDF-ul facturii nu a fost găsit.' };
      return await openWindowsDocument('print', document.filePath);
    } catch (error) {
      console.error('Invoice print failed:', error);
      return { success: false, error: error instanceof Error ? error.message : 'Factura nu a putut fi printată.' };
    }
  });

  handleTrustedIpc('manual-backup', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return { success: false };

    const result = await dialog.showSaveDialog(win, {
      title: 'Salvează Backup Bază de Date',
      defaultPath: `backup_stoc_${new Date().toISOString().slice(0,10)}.db`,
      filters: [{ name: 'SQLite Database', extensions: ['db', 'sqlite'] }]
    });

    if (result.canceled || !result.filePath) {
      return { success: false, canceled: true };
    }

    try {
      await createVerifiedSnapshot(result.filePath);
      return { success: true, path: result.filePath };
    } catch (e: any) {
      console.error('Manual backup failed:', e);
      return { success: false, error: 'Backupul nu a putut fi creat sau verificat.' };
    }
  });

  handleTrustedIpc('restore-backup', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return { success: false };

    const result = await dialog.showOpenDialog(win, {
      title: 'Alege Fișierul Backup',
      filters: [{ name: 'SQLite Database', extensions: ['db', 'sqlite'] }],
      properties: ['openFile']
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { success: false, canceled: true };
    }

    const filePath = result.filePaths[0];
    invalidateProtectedPublicationReceipts();
    const ok = await restoreDb(filePath);
    startDriverCashSync();
    return { success: ok };
  });

  handleTrustedIpc('get-last-backup-time', () => {
    return lastBackupTime;
  });

  handleTrustedIpc('check-for-updates', async () => {
    const state = await checkForUpdates();
    return { success: state.status !== 'error', state, error: state.error };
  });

  handleTrustedIpc('get-update-state', () => getUpdateState());

  handleTrustedIpc('start-update-download', async () => {
    await downloadUpdate();
    return { success: true };
  });

  handleTrustedIpc('install-update', () => {
    return { success: installUpdate() };
  });

  handleTrustedIpc('get-cloud-status', async () => {
    return await getCloudStatus();
  });

  handleTrustedIpc('connect-google-drive', async (event) => {
    const result = await connectGoogleDrive();
    if (!result.success) return result;
    if (getDeviceRole() === 'writer') {
      const initialSync = await createAndSaveCloudSnapshot(false);
      return { ...result, initialSync };
    }
    if (getDeviceRole() === 'viewer') {
      const syncResult = await syncViewerFromCloud();
      if (syncResult.updated) event.sender.send('database-replica-updated', syncResult);
      return { ...result, viewerSync: syncResult };
    }
    return result;
  });

  handleTrustedIpc('save-to-cloud', async () => {
    return await createAndSaveCloudSnapshot(false);
  });

  handleTrustedIpc('restore-from-cloud', async (_event, fileId?: string) => {
    invalidateProtectedPublicationReceipts();
    try { return await restoreFromCloud(validateCloudFileId(fileId)); }
    finally { startDriverCashSync(); }
  });

  handleTrustedIpc('disconnect-cloud', async () => {
    return await disconnectCloud();
  });

  handleTrustedIpc('upload-pdf-to-cloud', async (_event, invoiceId: number) => {
    invoiceDocumentIdentity(invoiceId);
    const {uploadInvoicePdf}=await import('../database/cloudSync');
    return uploadInvoicePdf(invoiceId);
  });
  handleTrustedIpc('billing:reconcilePdfs', async () => {
    const {reconcileInvoicePdfs}=await import('../database/cloudSync');
    return reconcileInvoicePdfs();
  });

  handleTrustedIpc('get-device-role', () => {
    return getDeviceState();
  });

  handleTrustedIpc('set-device-role', (_event, role: DeviceRole) => {
    const state = setDeviceRole(role);
    if (state.role === 'writer') applyPendingVatraDefault(db);
    startDriverCashSync();
    return state;
  });

  handleTrustedIpc('sync-viewer-now', async (event) => {
    const result = await syncViewerFromCloud();
    if (result.updated) event.sender.send('database-replica-updated', result);
    return result;
  });

  handleTrustedIpc('get-sync-status', async () => {
    const state = getDeviceState();
    const cloud = await getCloudStatus();
    return {
      active: cloud.syncHealth === 'healthy',
      connected: cloud.isConnected,
      connectionHealthy: cloud.connectionHealthy,
      syncHealth: cloud.syncHealth,
      lastError: cloud.lastError,
      rootFolderName: cloud.rootFolderName,
      role: state.role,
      lastSync: state.role === 'viewer' ? state.lastRemoteModifiedTime || null : cloud.lastCloudBackup,
      message: cloud.syncHealth === 'healthy'
        ? state.role === 'viewer' ? 'Viewer actualizat din Google Drive' : 'Writer sincronizat cu Google Drive'
        : cloud.lastError || (cloud.isConnected ? 'Copia Google Drive nu este la zi' : 'Google Drive neconectat'),
    };
  });
}
