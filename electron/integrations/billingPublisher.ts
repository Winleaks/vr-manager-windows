import { scheduleProtectedBillingPublication, ensureNormalBillingVisibility } from '../protectedRegistry/service';
import { db, waitForDatabaseReady } from "../database/db";
import { getDeviceRole } from "../device/deviceRole";
import { createVrBakerClient } from "./vrBakerIntegration";
import { financialPublicationQueue, publicationMetadata, savePublicationMetadata, publicationRetryDelay } from '../database/financialPublicationState';
import { normalBillingReadDatabase } from '../database/normalBillingVisibility';
import {
  acknowledgeBillingDelivery,
  prepareBillingDelivery,
} from "../database/billingPublication";
let running = false;
let scheduled: ReturnType<typeof setTimeout> | null = null;
let requested = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
const immediateCompanies = new Set<number>();
let immediateDatabase = db;

/** Called only after a payment was committed locally. One explicit wake-up can
 * bypass this company's backoff; failures retain the usual durable retry. */
export function publishCompanyPaymentNow(companyId: number) {
  if (getDeviceRole() !== 'writer') return;
  if (!Number.isSafeInteger(companyId) || companyId <= 0) throw new Error('Compania încasării este invalidă.');
  if (immediateDatabase !== db) { immediateCompanies.clear(); immediateDatabase = db; }
  immediateCompanies.add(companyId);
  if (scheduled) { clearTimeout(scheduled); scheduled = null; }
  if (running) return;
  requested = false;
  void publishBilling();
}
/** Event-driven wake-up; durable SQLite revisions remain the source of pending work. */
export function scheduleBillingPublication() {
  if (getDeviceRole() !== 'writer') return;
  requested = true;
  if (running || scheduled) return;
  scheduled = setTimeout(() => { scheduled = null; requested = false; void publishBilling(); }, 250);
  scheduled.unref();
}
/** A manual/reconnect request is queued even while a commit is in progress. */
export function retryBillingPublication(manual = false) {
  if (getDeviceRole() !== 'writer') return;
  if(manual) for(const row of financialPublicationQueue(db)) {const meta=publicationMetadata(db,row.company_id);if(meta.blockedRevision!==undefined)savePublicationMetadata(db,row.company_id,{...meta,blockedRevision:undefined});}
  for (const row of financialPublicationQueue(db)) if (row.state!=='association_required' && row.rateLimitUntil<=Date.now()) immediateCompanies.add(row.company_id);
  requested=true;
  if(running)return;
  requested=false;
  void publishBilling();
}
export function isBillingPublishing() { return running; }
export async function publishBilling() {
  if (running || getDeviceRole() !== "writer") return;
  if (immediateDatabase !== db) { immediateCompanies.clear(); immediateDatabase = db; }
  running = true;
  const connection = db;
  const current = () => db === connection && connection.open && getDeviceRole() === 'writer';
  let canRetry=false;
  const delegated = new Map<number, number>();
  const needsMerged = (id: number) => connection.prepare(
    'SELECT 1 FROM normal_billing_visibility WHERE company_id=? AND hidden=1'
  ).get(id);
  const handOff = (id: number, revision: number) => {
    if (!delegated.size) scheduleProtectedBillingPublication(false, true);
    delegated.set(id, revision);
  };
  try {
    await waitForDatabaseReady();
    if (!current()) return;
    await ensureNormalBillingVisibility();
    if (!current()) return;
    canRetry=true;
    const classified=financialPublicationQueue(db);
    for(const id of immediateCompanies) if(!classified.some(row=>row.company_id===id && row.state!=='association_required' && row.rateLimitUntil<=Date.now())) immediateCompanies.delete(id);
    if(!classified.some(row=>row.state!=='association_required' && row.rateLimitUntil<=Date.now() && (row.retry_at<=Date.now() || immediateCompanies.has(row.company_id)))) return;
    const client = createVrBakerClient();
    const control = await client.request<{ sync_enabled: boolean; protocol_version?: number; drive_folder_id?: string }>(
      "billing.status",
    );
    if (db !== connection || getDeviceRole() !== 'writer') return;
    if(control.drive_folder_id && /^[A-Za-z0-9_-]{10,200}$/.test(control.drive_folder_id)) {
      const setting=db.prepare("SELECT value FROM app_settings WHERE key='invoice_drive_folder_id'").get() as {value:string}|undefined;
      if(setting?.value && setting.value!==control.drive_folder_id) throw new Error('Folderul facturilor diferă de platformă.');
      if (!setting?.value) db.prepare("INSERT INTO app_settings(key,value) VALUES('invoice_drive_folder_id',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(control.drive_folder_id);
    }
    if(control.sync_enabled && control.protocol_version !== 2) throw new Error('Platforma necesită actualizarea protocolului financiar.');
    if (!control.sync_enabled) {canRetry=false; immediateCompanies.clear(); return; }
    if (getDeviceRole() !== "writer") return;
    const priority = new Set(immediateCompanies);
    immediateCompanies.clear();
    const queue = financialPublicationQueue(db).filter(row=>row.state!=='association_required' && row.rateLimitUntil<=Date.now() && (row.retry_at<=Date.now() || priority.has(row.company_id)));
    queue.sort((a,b)=>Number(priority.has(b.company_id))-Number(priority.has(a.company_id)));
    for (const {company_id, revision} of queue) {
      if (!current()) return;
      // Assigned companies with normal invoice exceptions still need one merged
      // protected/normal portal snapshot, never two competing publishers.
      if (needsMerged(company_id)) {
        priority.delete(company_id);
        handOff(company_id, revision);
        continue;
      }

      try {
        // A new operator receipt takes the next turn after the current
        // company's atomic commit, ahead of the remaining background backlog.
        if (immediateCompanies.size) {
          // Preserve explicit requests not yet attempted when a newer receipt
          // interrupts this snapshot, including companies still in backoff.
          for (const row of queue) if (priority.has(row.company_id)) immediateCompanies.add(row.company_id);
          break;
        }
        priority.delete(company_id);
        if (getDeviceRole() !== "writer" || db !== connection) return;
        const visible = () => normalBillingReadDatabase(db, company_id).prepare(`SELECT 1 FROM companies c
          WHERE c.id=? AND c.vrbaker_missing=0 AND NOT EXISTS (
            SELECT 1 FROM normal_billing_visibility v WHERE v.company_id=c.id AND v.hidden=1
          )`).get(company_id);
        if (!visible()) continue;
        const data = prepareBillingDelivery(db, company_id);
        const parts = Math.max(
          1,
          Math.ceil(Math.max(data.invoices.length, data.deleted.length) / 50),
        );
        for (let part = 0; part < parts; part++) {
          if (!current()) return;
          if (!visible()) throw new Error('Compania nu mai este disponibilă în facturarea normală.');
          await client.request("billing.stage", {
            ...data,
            invoices: data.invoices.slice(part * 50, (part + 1) * 50),
            deleted: data.deleted.slice(part * 50, (part + 1) * 50),
            part,
            parts,
          }, `${data.source_id}:${company_id}:${data.revision}:part:${part}`);
        }
        if (!current()) return;
        if (!visible()) continue;
        await client.request("billing.commit", {
          source_id: data.source_id,
          company_id: data.company_id,
          revision: data.revision,
        }, `${data.source_id}:${company_id}:${data.revision}:commit`);
        if (!current()) return;
        acknowledgeBillingDelivery(db, company_id, data.revision);
        savePublicationMetadata(db,company_id,{lastConfirmedAt:Date.now()});
        // Finish an older immutable delivery first, then send the newest
        // receipt immediately instead of waiting for another scheduled batch.
        if (db.prepare('SELECT 1 FROM billing_publication_queue WHERE company_id=? AND revision>published_revision').get(company_id)) immediateCompanies.add(company_id);
      } catch (error) {
        if (db !== connection) return;
        recordFailure(company_id,error);
      }
    }
  } catch (error) {
    immediateCompanies.clear();
    try {if(getDeviceRole()==='writer' && immediateDatabase===db) for(const row of financialPublicationQueue(db)) {
      if(row.state!=='association_required') recordFailure(row.company_id,error);
    }} catch {/* Visibility and database failures stay fail-closed. */}

  } finally {
    running = false;
    if(retryTimer){clearTimeout(retryTimer);retryTimer=null;}
    try {if(canRetry && getDeviceRole()==='writer' && immediateDatabase===db) {
      // Merged deliveries have their own durable retry and rate-limit handling.
      // A new revision still needs the normal publisher to wake the merged one.
      const pending=financialPublicationQueue(db).filter(row=>row.state!=='association_required'
        && (delegated.get(row.company_id) !== row.revision || !needsMerged(row.company_id)));
      if(pending.length){const due=Math.min(...pending.map(row=>row.nextAttemptAt!));retryTimer=setTimeout(()=>{retryTimer=null;void publishBilling();},Math.min(2147483647,Math.max(2000,due-Date.now())));retryTimer.unref();}
    }} catch {/* Startup/visibility retry is handled by the periodic wake. */}
    if (getDeviceRole() !== 'writer' || immediateDatabase !== db) immediateCompanies.clear();
    if (immediateCompanies.size) {
      requested = false;
      if (scheduled) { clearTimeout(scheduled); scheduled = null; }
      void publishBilling();
    } else if (requested) scheduleBillingPublication();
  }
}
function recordFailure(companyId:number,error:unknown) {
  const row=db.prepare('SELECT revision,attempts FROM billing_publication_queue WHERE company_id=?').get(companyId) as {revision:number;attempts:number};
  const failure=error as {retryable?:boolean;retryAfterMs?:number;message?:string};
  const blocked=failure?.retryable===false || /asociere|duplicată|protocol|Folderul facturilor|sumă|Suma|Factura/.test(failure?.message||'');
  const reason=blocked?'Asocierea sau configurația necesită corectare. Verifică Setări Facturare.':'Conexiunea cu platforma nu a confirmat datele. Reîncercare automată.';
  const delay=publicationRetryDelay(row.attempts,failure?.retryAfterMs);
  const meta=publicationMetadata(db,companyId);
  savePublicationMetadata(db,companyId,{...meta,blockedRevision:blocked?row.revision:undefined,reason,rateLimitUntil:failure?.retryAfterMs?Date.now()+failure.retryAfterMs:meta.rateLimitUntil});
  db.prepare('UPDATE billing_publication_queue SET last_error=?,attempts=attempts+1,retry_at=? WHERE company_id=?').run(reason,Date.now()+delay,companyId);
}
export function startBillingPublisher() {
  void publishBilling();
  setInterval(() => void publishBilling(), 300000).unref();
}
