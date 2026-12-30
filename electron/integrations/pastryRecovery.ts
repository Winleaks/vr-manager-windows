import type Database from 'better-sqlite3';
import type {EditRequest,StockEntry,PastryNotice,OfficeSnapshot} from '../../src/shared/pastryDaily';

type Db=Database.Database;
export type Command={action:'pastry.post'|'pastry.edit';entry:StockEntry|EditRequest};
type RecordState=Command & {status:PastryNotice['status'];retryAt:number;attempts?:number};
const prefix='pastry.manual.v1:';
const postKinds=new Set(['open','waste','sale','employee','goods_return','other','recount','accept','restore']);
const day=(s:string)=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s);
const validId=(s:string)=>typeof s==='string' && /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(s);

function validate({action,entry}:Command) {
  if(!entry || !validId(entry.request) || !day(entry.day) || typeof entry.product!=='string' || !entry.product ||
     !Number.isSafeInteger(entry.qty) || entry.qty<0 || entry.qty>2147483647)throw Error('Mișcare de stoc invalidă.');
  if(action==='pastry.post' && 'kind' in entry && postKinds.has(entry.kind) && !('action' in entry))return;
  if(action==='pastry.edit' && 'action' in entry && ['add','edit','cancel'].includes(entry.action) &&
      day(entry.toDay) && typeof entry.toProduct==='string' && typeof entry.reason==='string' &&
      typeof entry.version==='string' && typeof entry.targetVersion==='string')return;
  throw Error('Operație de patiserie invalidă.');
}

// Versions can change after a lost response. Never replace the stored command
// with new versions or infer success from a matching quantity alone.
function intent({action,entry:e}:Command){
  return JSON.stringify([action,e.day,e.product,e.qty,...('kind' in e?
    [e.kind,e.note,e.ref]:[e.action,e.toDay,e.toProduct,e.reason])]);
}
export function records(db:Db):RecordState[]{
  const rows=db.prepare("SELECT key,value FROM app_settings WHERE key GLOB 'pastry.manual.v1:*' ORDER BY rowid").all() as {key:string;value:string}[];
  return rows.map(row=>{
    const record:RecordState=JSON.parse(row.value);
    validate(record);
    if(row.key!==prefix+record.entry.request||!['pending','confirmed','review'].includes(record.status)||
      !Number.isFinite(record.retryAt))throw Error('Verifică operațiunile de stoc salvate local.');
    return record;
  });
}
export function stage(db:Db,cmd:Command):RecordState{
  validate(cmd);
  const all=records(db);
  const existing=all.find(row=>row.entry.request===cmd.entry.request);
  if(existing){
    if(existing.action!==cmd.action||JSON.stringify(existing.entry)!==JSON.stringify(cmd.entry))throw Error('Operație incompatibilă.');
    return existing;
  }
  if(all.some(row=>intent(row)===intent(cmd)))throw Error('Există deja o operațiune similară. Verifică starea ei în Producție înainte de a continua.');
  const record:RecordState={...cmd,status:'pending',retryAt:0};
  db.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(prefix+cmd.entry.request,JSON.stringify(record));
  return record;
}
export function transition(db:Db,record:RecordState,status:RecordState['status'],retryAt=0,attempts=record.attempts??0){
  const changed=db.prepare('UPDATE app_settings SET value=? WHERE key=? AND value=?')
    .run(JSON.stringify({...record,status,retryAt,attempts}),prefix+record.entry.request,JSON.stringify(record));
  if(changed.changes!==1)throw Error('Starea sincronizării s-a schimbat. Reîncarcă producția.');
}
export function acknowledge(db:Db,request:string){
  if(!validId(request))throw Error('Identificator invalid.');
  const record=records(db).find(r=>r.entry.request===request);
  if(!record)return;
  if(record.status==='pending')throw Error('Operațiunea nu este încă finalizată.');
  db.prepare('DELETE FROM app_settings WHERE key=? AND value=?').run(prefix+request,JSON.stringify(record));
}
export function notices(db:Db):PastryNotice[]{
  return records(db).map(({entry,status})=>({request:entry.request,status,day:entry.day,
    product:entry.product,qty:entry.qty,kind:'kind' in entry?entry.kind:entry.action}));
}

// Same local store as manual commands. Keep the original event untouched.
const movementPrefix='pastry.delivery.v1:';
// On an upgrade or restore, the previous Writer may already have sent these
// commands. Never infer acknowledgement or replay historical stock movements.
const initialized=new WeakSet<Db>();
export function preparePastryWriter(db:Db){
  if(initialized.has(db))return;
  const marker='pastry.upgrade.v178';
  db.transaction(()=>{
    if(db.prepare('SELECT 1 FROM app_settings WHERE key=?').get(marker))return;
    db.prepare(`INSERT OR IGNORE INTO app_settings(key,value)
      SELECT ? || request, ? FROM pastry_cash_events WHERE sent=0`)
      .run(movementPrefix,JSON.stringify({attempts:0,retryAt:0,reason:'legacy'}));
    for(const record of records(db)){
      if(record.status==='pending')transition(db,record,'review');
    }
    db.prepare('INSERT INTO app_settings(key,value) VALUES(?,?)').run(marker,'1');
  }).immediate();
  initialized.add(db);
}

export const failureQuery=`WITH failures AS MATERIALIZED (
  SELECT substr(key,${movementPrefix.length+1}) request,
    json_extract(value,'$.attempts') attempts,json_extract(value,'$.reason') reason,
    json_extract(value,'$.retryAt') retry_at
  FROM app_settings WHERE key GLOB '${movementPrefix}*'
)`;
export function recordFailure(db:Db,request:string,attempts:number,plan:ReturnType<typeof retryPlan>){
  const {reason,retryAt}=plan;
  db.prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(movementPrefix+request,JSON.stringify({attempts,reason,retryAt}));
}
export function clearFailure(db:Db,request:string){
  db.prepare('DELETE FROM app_settings WHERE key=?').run(movementPrefix+request);
}

// Zero means review, never automatic replay.
export function retryPlan(error:unknown, attempts:number){
  const e=error as {retryable?:boolean;retryAfterMs?:number;stockConflict?:boolean;status?:number}|null;
  const rejected=e?.retryable===false;
  const wait=Number.isFinite(e?.retryAfterMs)?Math.max(0,e!.retryAfterMs!):0;
  const terminal=rejected||attempts>=5;
  const delay=Math.max(wait,10000*2**(attempts-1)+Math.floor(Math.random()*1000));
  return {
    retryAt:terminal?0:Date.now()+delay,
    reason:rejected?(e?.stockConflict?'conflict':'rejected'):terminal?'uncertain':wait?'throttled':'temporary',
    stopBatch:!rejected||e?.status===401||e?.status===403
  };
}

export type Movement={request:string;kind:string;product:string;qty:number;ref:string|null;attempts:number};
export function nextMovement(db:Db){
  // A rejected sale must never be overtaken by its return. Keep FIFO within
  // a production family, while independent products can continue.
  return db.prepare(`${failureQuery}
    SELECT e.request,e.kind,e.product,e.qty,e.ref,coalesce(f.attempts,0) attempts
    FROM pastry_cash_events e
    LEFT JOIN failures f ON f.request=e.request
    LEFT JOIN pastry_sku_stock m ON m.sku=e.product
    WHERE e.sent=0 AND (f.request IS NULL OR f.retry_at BETWEEN 1 AND @now)
      AND NOT EXISTS (SELECT 1 FROM failures t JOIN pastry_cash_events x ON x.request=t.request WHERE x.sent=0 AND t.reason='throttled' AND t.retry_at>@now)
      AND (e.ref IS NULL OR EXISTS (
        SELECT 1 FROM pastry_cash_events parent WHERE parent.request=e.ref AND parent.sent=1))
      AND NOT EXISTS (
        SELECT 1 FROM pastry_cash_events earlier
        LEFT JOIN pastry_sku_stock alias ON alias.sku=earlier.product
        WHERE earlier.sent=0 AND earlier.seq<e.seq
          AND coalesce(alias.product,earlier.product)=coalesce(m.product,e.product))
    ORDER BY e.seq LIMIT 1`);
}

export function movementIssue(db:Db,report:OfficeSnapshot['report']){
  const first=db.prepare(`${failureQuery} SELECT e.product,e.qty,f.reason,f.retry_at,count(*) over() total
    FROM failures f JOIN pastry_cash_events e ON e.request=f.request
    WHERE e.sent=0 ORDER BY f.retry_at,e.seq LIMIT 1`).get() as
    {product:string;qty:number;reason:string;retry_at:number;total:number}|undefined;
  if(!first)return '';
  const product=report.products.find(p=>p.id===(report.aliases?.[first.product]??first.product));
  if(first.reason==='legacy'){
    return `Mișcări de verificat înainte de sincronizare: ${first.total}. Prima mișcare provine din versiunea anterioară. Produs: ${product?.name||first.product}, cantitate: ${first.qty}. Verifică documentul și soldul. Mișcarea nu a fost retrimisă.`;
  }
  const detail=first.reason==='conflict'?'Conflict de stoc.':first.reason==='rejected'?'Operațiune refuzată.':'Confirmarea lipsește.';
  const action=first.retry_at?'Se va reîncerca automat.':'Retrimiterea automată s-a oprit. Verifică documentul și soldul înainte de orice corecție.';
  return `Mișcări nesincronizate cu erori: ${first.total}. ${product?.name||first.product} · cantitate trimisă ${first.qty}. ${detail} ${action}`;
}
