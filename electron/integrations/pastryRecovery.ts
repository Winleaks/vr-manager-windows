import type Database from 'better-sqlite3';
import type {EditRequest,StockEntry,PastryNotice} from '../../src/shared/pastryDaily';

type Db=Database.Database;
export type Command={action:'pastry.post'|'pastry.edit';entry:StockEntry|EditRequest};
type RecordState=Command & {status:PastryNotice['status'];retryAt:number};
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
export function transition(db:Db,record:RecordState,status:RecordState['status'],retryAt=0){
  const changed=db.prepare('UPDATE app_settings SET value=? WHERE key=? AND value=?')
    .run(JSON.stringify({...record,status,retryAt}),prefix+record.entry.request,JSON.stringify(record));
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
