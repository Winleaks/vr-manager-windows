import { ensureNormalBillingVisibility } from '../protectedRegistry/service';
import {driverCashHasPriority} from './driverCashQueue';
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { readRevision } from '../database/readRevision.ts';
import { db, waitForDatabaseReady } from '../database/db';
import { getDeviceRole } from '../device/deviceRole';
import { documentSyncStatus, dueDocuments, retryDocumentSync, trackDocumentUpload } from '../database/documentSyncQueue';
import { isDocumentDriveConnected, uploadInvoicePdf, uploadCreditNotePdfToCloud, cleanupPublishedInvoiceCopies } from '../database/cloudSync';
import { readCreditNote, setCreditNotePdfState } from '../database/repositories/billingRepo';
import { generateCreditNotePdf } from '../reports/creditNotePdf';
import { saveCreditNotePdf } from '../reports/creditNoteDelivery';
import { withInvoiceDriveLock } from './invoiceDriveDocument';
import { invoiceCopyCleanupError, retryInvoiceCopyCleanup } from '../database/invoiceDriveIdentity';
import { normalBillingReadDatabase, normalBillingVisibilityReady } from '../database/normalBillingVisibility';
import type { DocumentSyncStatus } from '../../src/shared/documentSyncTypes';

let running = false;
let retryRequested = false;
let workerError: string | null = null;
let idleRevision: string | undefined;

export function getDocumentSyncStatus(): DocumentSyncStatus {
  const canRetry = getDeviceRole() === 'writer';
  const connected = Boolean(isDocumentDriveConnected());
  // Entity refreshes deliberately invalidate this projection. Until it is
  // verified, neither counts nor document references may use the raw tables.
  if (!normalBillingVisibilityReady(db)) return {
    pending: null, blocked: null, items: [], running, workerError: null, canRetry, connected,
    verificationPending: true,
    statusMessage: !canRetry
      ? 'Documentele așteaptă verificarea facturării pe Writer. Sincronizează baza actualizată de Writer.'
      : !connected
        ? 'Verificarea documentelor așteaptă conexiunea Drive. Reconectează contul din Setări pe Writer.'
        : running
          ? 'Se verifică facturarea înaintea sincronizării documentelor…'
          : 'Documentele așteaptă verificarea facturării. Reîncercarea este automată; verifică legătura cu Drive pe Writer dacă mesajul persistă.',
  };
  const revision = db.inTransaction ? undefined : readRevision(db);
  const status = { running, canRetry, connected, verificationPending: false, statusMessage: null };
  // Only remember an empty result. Role, connectivity and visibility are always live.
  if (revision && idleRevision === revision) {
    return { ...status, pending: 0, blocked: 0, items: [], workerError };
  }
  idleRevision = undefined;
  const reader = normalBillingReadDatabase(db, undefined, 'lookup');
  const queue = db.prepare("SELECT 1 FROM document_sync_queue WHERE state IN ('blocked','pending') LIMIT 1").get()
    ? documentSyncStatus(reader)
    : { pending: 0, blocked: 0, items: [] };
  const error = workerError || (db.prepare('SELECT 1 FROM invoice_drive_identity WHERE cleanup_error IS NOT NULL LIMIT 1').get()
    ? invoiceCopyCleanupError(reader) : null);
  if (revision && !error && !queue.pending && readRevision(db) === revision) idleRevision = revision;
  return { ...status, ...queue, workerError: error };
}

export async function syncCreditNoteDocument(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Credit Note invalid.');
  const connection = db;
  // Negative keys keep credits separate from positive invoice IDs and serialize
  // manual/background calls through the same lock.
  return withInvoiceDriveLock(-id, async () => {
    let saved: ReturnType<typeof saveCreditNotePdf> | undefined;
    const result = await trackDocumentUpload(connection,'credit_note',id,
      () => getDeviceRole() === 'writer' && connection === db && connection.open, async () => {
        const note = readCreditNote(id);
        const assertCurrent = () => {
          if (getDeviceRole() !== 'writer' || connection !== db || !connection.open ||
              (normalBillingReadDatabase(connection, note.company_id).prepare('SELECT status FROM credit_notes WHERE id=?').get(id) as {status:string}|undefined)?.status !== note.status) throw new Error('Documentul sau calculatorul Writer s-a schimbat.');
        };
        const pdf = generateCreditNotePdf(note);
        saved = saveCreditNotePdf(app.getPath('documents'),note.company_name,note.reference,pdf);
        const legacyPath=path.join(app.getPath('documents'),'VR - Hub Management','Credit Notes',String(note.issuer_code).toLowerCase(),saved.filename);
        if (legacyPath !== saved.filePath && fs.existsSync(legacyPath)) {
          try { fs.unlinkSync(legacyPath); } catch { /* Keep a locked legacy local copy. */ }
        }
        setCreditNotePdfState(id,saved.filePath,'ready','pending');
        const cloud = await uploadCreditNotePdfToCloud(saved.filename,note.company_name,note.issuer_code,pdf,assertCurrent);
        assertCurrent();
        setCreditNotePdfState(id,saved.filePath,'ready',cloud.success ? 'ready' : 'error');
        return cloud;
      });
    // The existing IPC distinguishes a valid local file from its cloud status.
    return { success: Boolean(saved), ...saved, message: saved ? undefined : result.error, cloud: result };
  });
}

export async function syncPendingDocuments() {
  if (running || getDeviceRole() !== 'writer') return;
  const connection = db;
  const current = () => connection === db && connection.open && getDeviceRole() === 'writer';
  running = true;
  try {
    await waitForDatabaseReady();
    if (!current() || !isDocumentDriveConnected()) return;
    await ensureNormalBillingVisibility();
    if (!current()) return;
    workerError = null;
    for (const item of dueDocuments(normalBillingReadDatabase(connection, undefined, 'lookup'))) {
      if(driverCashHasPriority()) return;
      if (getDeviceRole() !== 'writer' || connection !== db || !connection.open || !isDocumentDriveConnected()) return;
      // A manual upload may have completed since selection. Do not regenerate it.
      const pending = connection.prepare("SELECT 1 FROM document_sync_queue WHERE kind=? AND document_id=? AND generation=? AND state='pending'").get(item.kind,item.document_id,item.generation);
      if (!pending) continue;
      if (item.kind === 'invoice') await uploadInvoicePdf(item.document_id);
      else await syncCreditNoteDocument(item.document_id);
    }
    if (current() && isDocumentDriveConnected()) await cleanupPublishedInvoiceCopies();
  } catch {
    if (current()) workerError = 'Sincronizarea documentelor nu s-a finalizat. Documentele rămân în așteptare; reîncearcă din acest panou.';
  } finally {
    running = false;
    const retry = retryRequested;
    retryRequested = false;
    if (retry && current() && isDocumentDriveConnected()) await syncPendingDocuments();
  }
}

export function retryPendingDocuments() {
  if (getDeviceRole() !== 'writer') throw new Error('Doar Writer poate relua încărcările.');
  // An unverified snapshot must be refreshed before changing document jobs.
  if (normalBillingVisibilityReady(db)) {
    retryDocumentSync(db);
    retryInvoiceCopyCleanup(db);
  }
  workerError = null;
  if (running) retryRequested = true;
  else void syncPendingDocuments();
  return getDocumentSyncStatus();
}

export function startDocumentSync() {
  void syncPendingDocuments();
  const timer = setInterval(() => void syncPendingDocuments(), 30_000);
  timer.unref();
  app.once('before-quit', () => clearInterval(timer));
}
