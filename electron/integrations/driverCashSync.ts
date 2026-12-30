import { applyRoutedDriverCash } from '../protectedRegistry/service';
import { staleDriverReceipt } from '../../src/shared/driverCashRevision.ts';
import {decideManualReview,manualCashCandidates,manuallyResolvedRoot} from '../database/driverCashReview';
import {validateCashPage,setDriverCashPriority} from './driverCashQueue';
import {deferDriverCash} from '../database/driverCashQueue';
import { randomUUID } from 'node:crypto';
import { db, waitForDatabaseReady } from '../database/db';
import { getDeviceRole } from '../device/deviceRole';
import { createVrBakerClient } from './vrBakerIntegration';
import {processDriverCashBatch} from './driverCashProcessor';
import {recordDriverCashConflict,validateDriverCashCommand} from '../database/driverCash';
import {legacyDriverCashRoutingError,recoverDriverCashRouting,recoverDriverCashAssociation,retryCashRoot} from './driverCashRecovery';
import * as billingRepo from '../database/repositories/billingRepo';
import {EntityAssociationConflict} from '../database/entitySync';
import {invalidateNormalBillingVisibility} from '../database/normalBillingVisibility';
import { publishBilling } from './billingPublisher';
let running: Promise<void> | undefined;
let requested=false;
let environmentGeneration=0;
let notificationWake: (() => void) | undefined;
export function syncDriverCash() {
  requested=true;
  if (running) return running;
  const original = db, generation = environmentGeneration;
  running = (async () => {
    do {
      requested = false;
      await run();
    } while (requested && db === original && original.open && generation === environmentGeneration);
  })().finally(() => { running = undefined; setDriverCashPriority(false); });
  return running;
}
export function sourceId() {
  const row = db.prepare('SELECT source_id FROM billing_publication_identity WHERE id=1').get() as {source_id:string}|undefined;
  if (!row) throw new Error('Identitatea Writer nu este configurată.');
  return row.source_id;
}
async function run() {
  if (getDeviceRole() !== 'writer') return;
  await waitForDatabaseReady();
  if(getDeviceRole()!=='writer')return;
  const connection = db;
  const generation = environmentGeneration;
  const client = createVrBakerClient();
  const source = sourceId();
  const current=()=>generation===environmentGeneration && db===connection && getDeviceRole()==='writer';
  const retry=(operationId:string)=>retryReviewedCash(client,source,operationId,current);
  await recoverDriverCashRouting(db,retry,current);
  if(!current()) return;
  // A review decision is durable before its retry request. Resume it after crashes.
  const decisions=db.prepare("SELECT o.operation_id FROM driver_cash_reviews r JOIN driver_cash_operations o USING(operation_id) WHERE r.decision IN ('distinct','manual') AND o.state IN ('CONFLICT','RETRY_PENDING')").all() as Array<{operation_id:string}>;
  for(const row of decisions) {await retryCashRoot(db,row.operation_id,()=>retry(row.operation_id),current);if(!current())return;}
  const outbox = db.prepare("SELECT payload,operation_id FROM driver_cash_office_outbox WHERE state='PENDING'").all() as any[];
  for (const row of outbox) {
    if (!current()) return;
    try { await client.request('driver.cash.correct',JSON.parse(row.payload),row.operation_id); }
    catch (error) {
      if (!current()) return;
      if ((error as any)?.retryable === false) db.prepare("UPDATE driver_cash_office_outbox SET state='CONFLICT',last_error=? WHERE operation_id=?")
        .run('Corectarea s-a suprapus cu o altă operație. Reîncarcă încasările.',row.operation_id);
      else throw error;
    }
  }
  if (!current()) return;
  const cursor = Number((db.prepare("SELECT value FROM app_settings WHERE key='driver_cash_cursor'").get() as any)?.value || 0);
  const deferredAtStart = db.prepare('SELECT operation_id FROM driver_cash_delivery_retries').all() as Array<{operation_id:string}>;
  const observedOperations = new Set<string>();
  let pageAfter=0,through:number|undefined;
  const blocked=new Set<string>();
  setDriverCashPriority(true);
  do {
  const fetchPage=()=>client.request<unknown>('driver.cash.pending',{source_id:source,after:cursor,protocol_version:3,page_after:pageAfter,through});
  let page=validateCashPage(await fetchPage(),pageAfter,through);
  through=page.through;
  let incoming=page.items;
  for (const item of incoming) observedOperations.add(validateDriverCashCommand(item).operation_id);
  if(!current()) return;
  const refresh=incoming.map(validateDriverCashCommand).filter(c=>!c.association_error && c.company_id &&
    (c.state==='PENDING' || c.recoverable_association===true) && !blocked.has(c.root_operation_id) &&
    !db.prepare('SELECT 1 FROM driver_cash_delivery_retries WHERE root_id=? AND next_attempt_ms>?').get(c.root_operation_id,Date.now()) &&
    (db.prepare('SELECT state FROM driver_cash_operations WHERE operation_id=?').get(c.operation_id) as any)?.state!=='PROCESSED');
  if(refresh.length) {
    const snapshot=await client.fetchEntitySnapshot([...new Set(refresh.map(c=>c.store_id))]);
    if(!current()) return;
    for(const store of snapshot.stores) {
      try {
        billingRepo.syncEntitiesFromVrBaker(store.company ? [store.company] : [],[store],{complete:false});
      }catch(error) {
        if(!(error instanceof EntityAssociationConflict)) throw error;
        for(const c of incoming as any[]) if(c.store_id===store.id) c.association_error=error.message;
      }
    }
    invalidateNormalBillingVisibility(db);
  }
  let recovered=false;
  for(const input of incoming) {
    const c=validateDriverCashCommand(input);
    if(c.state==='CONFLICT' && c.hub_result?.error===legacyDriverCashRoutingError) {
      recordDriverCashConflict(db,c,legacyDriverCashRoutingError);recovered=true;
    } else if(await recoverDriverCashAssociation(db,c,retry,current)) recovered=true;
    if(!current()) return;
  }
  if(recovered) {
    await recoverDriverCashRouting(db,retry,current);
    if(!current()) return;
    page=validateCashPage(await fetchPage(),pageAfter,through);incoming=page.items;
  }
  await processDriverCashBatch(db,incoming,source,{
    current,saveCursor,
    skipRoot:root=>blocked.has(root) || Boolean(db.prepare('SELECT 1 FROM driver_cash_delivery_retries WHERE root_id=? AND next_attempt_ms>?').get(root,Date.now())),
    defer:command=>{deferDriverCash(db,command);blocked.add(command.root_operation_id);},
    completed:operation=>{db.prepare('DELETE FROM driver_cash_delivery_retries WHERE operation_id=?').run(operation);},
    apply:async command=>applyRoutedDriverCash(command),
    ack:(payload,key)=>client.request('driver.cash.ack',{...payload,protocol_version:2},key),
  });
  if (incoming.length && current()) void publishBilling();
  pageAfter=page.next_page_after;
  if(!page.has_more || !current()) break;
  } while(current());
  if (current()) {
    // A lost ACK response can leave a deferred item below the advanced cursor.
    // The authoritative full pending scan has now confirmed it is no longer queued.
    for (const row of deferredAtStart) if (!observedOperations.has(row.operation_id)) {
      db.prepare("DELETE FROM driver_cash_delivery_retries WHERE operation_id=? AND EXISTS(SELECT 1 FROM driver_cash_operations o WHERE o.operation_id=? AND o.state IN ('PROCESSED','CONFLICT'))")
        .run(row.operation_id,row.operation_id);
    }
  }
}
export async function correctHubDriverCash(transactionId: number | string, amount: number, expectedRevision?: number) {
  if (getDeviceRole()!=='writer') throw new Error('Numai Writer poate corecta încasările.');
  if (!Number.isFinite(amount) || amount<0 || Math.abs(amount*100-Math.round(amount*100))>0.00001 || amount*100>100000000000) throw new Error('Suma trebuie să aibă maximum două zecimale.');
  const row = typeof transactionId === 'string' ? db.prepare('SELECT * FROM driver_cash_receipts WHERE root_id=?').get(transactionId) as any
    : db.prepare(`SELECT r.* FROM cash_transactions t JOIN driver_cash_receipts r ON r.root_id=t.driver_cash_root WHERE t.id=?`).get(transactionId) as any;
  if (!row) throw new Error('Încasarea nu există.');
  if (row.revision!==expectedRevision) throw new Error(staleDriverReceipt);
  const previous = db.prepare('SELECT * FROM driver_cash_office_outbox WHERE root_id=?').get(row.root_id) as any;
  const operation = previous?.operation_id ?? randomUUID();
  if (previous) {
    if (JSON.parse(previous.payload).amount_pence!==Math.round(amount*100)) throw new Error('Există deja o corectare în așteptare.');
  } else {
    const payload = {source_id:sourceId(),operation_id:operation,root_operation_id:row.root_id,previous_operation_id:row.latest_operation_id,
      expected_revision:row.revision,recorded_at_ms:Date.now(),amount_pence:Math.round(amount*100)};
    db.prepare('INSERT INTO driver_cash_office_outbox(root_id,operation_id,payload) VALUES(?,?,?)').run(row.root_id,operation,JSON.stringify(payload));
  }
  // syncDriverCash schedules another pass when a correction arrives mid-batch.
  const connection = db, generation = environmentGeneration;
  const assertCurrent = () => {
    if (!connection.open || db !== connection || generation !== environmentGeneration || getDeviceRole() !== 'writer') throw Error('Reverifică încasarea pe Writer.');
  };
  const lookup = connection.prepare('SELECT state FROM driver_cash_office_outbox WHERE operation_id=?');
  let syncError: unknown;
  try {
    await syncDriverCash();
    assertCurrent();
  } catch (error) {
    // A lost acknowledgement can arrive after the correction has already committed.
    syncError = error;
  }
  assertCurrent();
  const processed = connection.prepare('SELECT state FROM driver_cash_operations WHERE operation_id=?').get(operation) as {state:string} | undefined;
  if (processed?.state === 'PROCESSED') return true;
  const queued = lookup.get(operation) as {state:string} | undefined;
  if (queued?.state === 'CONFLICT' || processed?.state === 'CONFLICT') throw new Error('Corectarea necesită verificare. Există o operație concurentă.');
  if (queued) throw new Error('Corectarea este salvată local și în așteptarea confirmării. Nu repeta operația.');
  if (syncError) throw syncError;
  throw new Error('Starea corectării nu a putut fi confirmată. Verifică încasările.');
}
export function wakeDriverCashSync() { notificationWake?.(); }
export function bindDriverCashWake(wake: (() => void) | undefined) { notificationWake = wake; }
export function invalidateDriverCashEnvironment() { environmentGeneration++; }
export function driverCashSourceId() { return sourceId(); }
export function setDriverCashConnectionError() {
  if(db?.open && getDeviceRole()==='writer') setSyncError('Conexiunea pentru încasări este indisponibilă. Încasările rămân salvate și vor fi recuperate la reconectare.');
}
export function nextDriverCashRetry(): number | null {
  if (!db?.open || getDeviceRole() !== 'writer') return null;
  const row = db.prepare('SELECT min(next_attempt_ms) AS deadline FROM driver_cash_delivery_retries').get() as {deadline: number | null};
  return row.deadline;
}
export async function attemptDriverCashSync() {
  await waitForDatabaseReady();
  if(getDeviceRole()!=='writer') return;
  if((db.prepare("SELECT value FROM app_settings WHERE key='driver_cash_sync_paused'").get() as any)?.value==='1') {
    throw Object.assign(new Error('Sincronizarea încasărilor este în pauză.'), {retryable: false});
  }
  const connection = db, generation = environmentGeneration;
  try { await syncDriverCash(); if (connection===db && generation===environmentGeneration) setSyncError(null); }
  catch(error) {
    if (connection===db && generation===environmentGeneration && db.open) {
      setSyncError(error instanceof Error?error.message:'Sincronizare indisponibilă.');
      if((error as any)?.retryable===false) db.prepare("INSERT INTO app_settings(key,value) VALUES('driver_cash_sync_paused','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
    }
    throw error;
  }
}

function saveCursor(sequence: number) {
  const old=Number((db.prepare("SELECT value FROM app_settings WHERE key='driver_cash_cursor'").get() as any)?.value||0);
  db.prepare("INSERT INTO app_settings(key,value) VALUES('driver_cash_cursor',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(Math.max(old,sequence)));
}
function setSyncError(error: string | null) {
  db.prepare("INSERT INTO app_settings(key,value) VALUES('driver_cash_sync_error',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE value IS NOT excluded.value").run(error?.slice(0,500)??null);
}
export const isDriverCashRunning = () => Boolean(running);
export function driverCashStatus() {
  return {error:(db.prepare("SELECT value FROM app_settings WHERE key='driver_cash_sync_error'").get() as any)?.value??null,
    reviews:db.prepare("SELECT o.operation_id,o.request,o.result,r.decision FROM driver_cash_reviews r JOIN driver_cash_operations o USING(operation_id) WHERE o.state<>'PROCESSED'").all().map((r:any)=>({...r,candidates:manualCashCandidates(db,JSON.parse(r.request)),manualRoot:manuallyResolvedRoot(db,JSON.parse(r.request).root_operation_id)})),
    conflicts:db.prepare(`SELECT operation_id,root_id,result,
      (SELECT amount_pence FROM driver_cash_receipts WHERE root_id=driver_cash_operations.root_id) AS before,
      json_extract(request,'$.amount_pence') AS requested FROM driver_cash_operations WHERE state='CONFLICT' AND NOT EXISTS(SELECT 1 FROM driver_cash_reviews r WHERE r.operation_id=driver_cash_operations.operation_id) AND EXISTS(SELECT 1 FROM driver_cash_operations history WHERE history.root_id=driver_cash_operations.root_id AND json_extract(history.request,'$.amount_pence')>0)`).all().map(({before,requested,...row}:any)=>({...row,conflict:before!=null && Number.isSafeInteger(requested)
      ? `Corecție neaplicată: £${(before/100).toFixed(2)} → £${(requested/100).toFixed(2)}` : undefined})),
    pending:db.prepare("SELECT operation_id,result FROM driver_cash_operations WHERE state IN ('PROCESSING','RETRY_PENDING','RETRY_READY') AND EXISTS(SELECT 1 FROM driver_cash_operations history WHERE history.root_id=driver_cash_operations.root_id AND json_extract(history.request,'$.amount_pence')>0)").all(),
    receipts:db.prepare(`SELECT r.*,(SELECT json_extract(request,'$.amount_pence') FROM driver_cash_operations WHERE operation_id=r.root_id) AS initial_pence,COALESCE(s.name,'Magazin în așteptarea asocierii') AS store_name,d.name AS driver_name,COALESCE(c.name,'Companie neasociată') AS company_name FROM driver_cash_receipts r
      LEFT JOIN stores s ON s.id=r.store_id LEFT JOIN companies c ON c.id=r.company_id JOIN drivers d ON d.id=r.driver_id WHERE EXISTS(SELECT 1 FROM driver_cash_operations history WHERE history.root_id=r.root_id AND json_extract(history.request,'$.amount_pence')>0) ORDER BY recorded_at_ms DESC LIMIT 100`).all(),
    invalidReports:db.prepare('SELECT d.date FROM driver_cash_report_invalidations i JOIN cash_days d ON d.id=i.cash_day_id').all(),
    retrying:db.prepare('SELECT operation_id,result FROM driver_cash_delivery_retries').all(),
    syncing:Boolean(running),
    officeRequests:db.prepare('SELECT root_id,state,last_error FROM driver_cash_office_outbox').all()};
}
export async function retryDriverCashConflict(operationId: string) {
  if (getDeviceRole()!=='writer') throw new Error('Numai Writer poate rezolva conflictele.');
  const connection=db;
  const row=db.prepare("SELECT request,result,root_id FROM driver_cash_operations WHERE operation_id=? AND state IN ('CONFLICT','RETRY_PENDING')").get(operationId) as any;
  if (!row) throw new Error('Conflictul nu mai este disponibil.');
  if((db.prepare('SELECT decision FROM driver_cash_reviews WHERE operation_id=?').get(operationId) as any)?.decision==='pending') throw Error('Alege o rezolvare pentru posibila dublură.');
  const client=createVrBakerClient();
  const source=sourceId();
  await retryCashRoot(db,operationId,()=>retryReviewedCash(client,source,operationId,()=>connection===db&&getDeviceRole()==='writer'),()=>connection===db&&getDeviceRole()==='writer');
  await syncDriverCash();
}

export function discardRejectedDriverCashOffice(rootId:string) {
  if(getDeviceRole()!=='writer') throw new Error('Numai Writer poate modifica operațiile.');
  db.transaction(()=>{
    const row=db.prepare("SELECT * FROM driver_cash_office_outbox WHERE root_id=? AND state='CONFLICT'").get(rootId);
    if(!row) throw new Error('Corectarea nu este respinsă.');
    db.prepare("INSERT INTO billing_audit_events(event_type,details) VALUES('driver_cash_office_rejected',?)").run(JSON.stringify(row));
    db.prepare("DELETE FROM driver_cash_office_outbox WHERE root_id=? AND state='CONFLICT'").run(rootId);
  })();
}

export async function resumeDriverCashSync() {
  if(getDeviceRole()!=='writer') throw Error('Numai Writer poate sincroniza încasările.');
  db.prepare('UPDATE driver_cash_delivery_retries SET next_attempt_ms=0').run();
  db.prepare("DELETE FROM app_settings WHERE key='driver_cash_sync_paused'").run();
  try { await syncDriverCash(); setSyncError(null); wakeDriverCashSync(); }
  catch(error) { setSyncError(error instanceof Error?error.message:'Sincronizare indisponibilă.'); throw error; }
}

export async function resolveDriverCashReview(operationId:unknown,decision:unknown,cashId:unknown) {
 if(getDeviceRole()!=='writer') throw Error('Numai Writer poate verifica încasările.');
 if(running) await running;
 if(getDeviceRole()!=='writer') throw Error('Numai Writer poate verifica încasările.');
 decideManualReview(db,operationId,decision,cashId);
 await retryDriverCashConflict(String(operationId));
}

async function retryReviewedCash(client:ReturnType<typeof createVrBakerClient>,source:string,operationId:string,current:()=>boolean) {
 if(!current())return;
 const review=db.prepare('SELECT decision FROM driver_cash_reviews WHERE operation_id=?').get(operationId);
 if(review) {
  const row=db.prepare('SELECT result FROM driver_cash_operations WHERE operation_id=?').get(operationId) as any;
  return client.request('driver.cash.review.retry',{source_id:source,operation_id:operationId,result:JSON.parse(row.result)},`${operationId}:review-retry-v3`);
 }
 return client.request('driver.cash.retry',{source_id:source,operation_id:operationId},`${operationId}:routing-retry-v127`);
}
