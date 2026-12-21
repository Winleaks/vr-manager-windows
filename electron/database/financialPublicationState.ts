import type Database from 'better-sqlite3';
import { retiredLegacyCompanyIds } from './legacyEntityRepair.ts';
import { assertNormalBillingVisibilityReady, normalBillingReadDatabase } from './normalBillingVisibility.ts';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type PublicationState = 'pending' | 'temporary_error' | 'association_required';
export function publicationMetadata(db: Database.Database, id: number): {blockedRevision?:number; lastConfirmedAt?:number; rateLimitUntil?:number; reason?:string} {
  const row=db.prepare('SELECT value FROM app_settings WHERE key=?').get(`billing_publication_state:${id}`) as {value:string}|undefined;
  return parseMetadata(row?.value);
}
function parseMetadata(value:string|null|undefined):ReturnType<typeof publicationMetadata> {
  try{return value ? (JSON.parse(value) ?? {}) : {};}catch{return {};}
}
export function savePublicationMetadata(db: Database.Database,id:number,value:ReturnType<typeof publicationMetadata>) {
  db.prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(`billing_publication_state:${id}`,JSON.stringify(value));
}
export function financialPublicationQueue(db: Database.Database, now=Date.now()) {
  // A globally empty queue cannot have visible work. Never expose unfiltered rows.
  assertNormalBillingVisibilityReady(db);
  if (!db.prepare('SELECT 1 FROM billing_publication_queue WHERE revision>published_revision LIMIT 1').get()) return [];
  const visible=normalBillingReadDatabase(db);
  const exists=(table:string,condition:string,id:number)=>!!db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(table)&&!!db.prepare(`SELECT 1 FROM ${table} WHERE ${condition} LIMIT 1`).get(id);
  const rows=visible.prepare(`SELECT q.*,c.name,c.supabase_company_id,a.value AS metadata
    FROM billing_publication_queue q JOIN companies c ON c.id=q.company_id
    LEFT JOIN app_settings a ON a.key='billing_publication_state:'||q.company_id
    WHERE q.revision>q.published_revision AND c.vrbaker_missing=0 ORDER BY q.company_id`).all() as Array<{metadata:string|null;company_id:number;name:string;supabase_company_id:string;revision:number;published_revision:number;retry_at:number;attempts:number;last_error:string|null}>;
  if (!rows.length) return [];
  const retired=retiredLegacyCompanyIds(db);
  // Association uniqueness is global, including mappings outside the visible register.
  const duplicates=new Set((db.prepare(`SELECT lower(supabase_company_id) AS external FROM companies
    WHERE supabase_company_id IS NOT NULL GROUP BY supabase_company_id COLLATE NOCASE HAVING count(*)>1`)
    .all() as {external:string}[]).map(row=>row.external));
  type Store = {id:number;name:string;supabase_store_id:string;company_id:number};
  const byCompany=new Map<number,Store[]>();
  for(let offset=0;offset<rows.length;offset+=500){
    const ids=rows.slice(offset,offset+500).map(row=>row.company_id);
    const stores=visible.prepare(`SELECT DISTINCT s.company_id,s.id,s.name,s.supabase_store_id
      FROM stores s JOIN invoices i ON i.store_id=s.id WHERE s.company_id IN (${ids.map(()=>'?').join(',')})
      ORDER BY s.company_id,s.id`).all(...ids) as Store[];
    for(const store of stores){
      const group=byCompany.get(store.company_id)??[];
      group.push(store);
      byCompany.set(store.company_id,group);
    }
  }
  return rows.filter(row=>!retired.has(row.company_id)).flatMap(({metadata,...row})=>{
    const id=row.company_id;
    if(row.supabase_company_id==='vrbaker-unassigned-company' && row.published_revision===0 &&
      !exists('invoices','store_id IN (SELECT id FROM stores WHERE company_id=?)',id)&&!exists('payments','company_id=?',id)&&
      !exists('credit_notes','company_id=?',id)&&!exists('company_credit_entries','company_id=?',id)&&
      !exists('company_issuer_credits','company_id=? AND balance<>0',id)&&!exists('companies','id=? AND credit_balance<>0',id)&&
      !exists('billing_publication_deleted','company_id=?',id)&&!exists('billing_publication_delivery','company_id=?',id)) return [];
    const stores=byCompany.get(id)??[];
    let reason: string|null=null;
    if(!uuid.test(row.supabase_company_id||'')) reason='Compania nu are o asociere VR Baker validă.';
    else if(duplicates.has(row.supabase_company_id.toLowerCase())) reason='Asociere de companie duplicată; corectează asocierea.';
    else if(stores.some(s=>!uuid.test(s.supabase_store_id||''))) reason='O factură are un magazin fără asociere VR Baker validă.';
    const meta=parseMetadata(metadata);
    if(!reason&&meta.blockedRevision===row.revision) reason=meta.reason||'Asocierea sau configurația necesită corectare.';
    const state:PublicationState=reason?'association_required':row.last_error?'temporary_error':'pending';
    return [{...row,state,reason:reason||row.last_error,stores:reason?stores.map(s=>({id:s.id,name:s.name})):[],lastConfirmedAt:meta.lastConfirmedAt??null,nextAttemptAt:state==='association_required'?null:Math.max(row.retry_at,meta.rateLimitUntil||0,now),rateLimitUntil:meta.rateLimitUntil||0}];
  });
}
export function pendingFinancialCompanyCount(db: Database.Database) {return financialPublicationQueue(db).length;}
export function publicationRetryDelay(attempts:number,retryAfterMs=0) {
  return Math.max([2000,5000,15000,30000,60000][Math.min(Math.max(0,attempts),4)], Number.isFinite(retryAfterMs)?retryAfterMs:0);
}

export function lastFinancialConfirmation(db: Database.Database) {
  const rows=normalBillingReadDatabase(db).prepare(`SELECT a.value FROM companies c
    JOIN app_settings a ON a.key='billing_publication_state:'||c.id`).all() as {value:string}[];
  return rows.reduce<number|null>((latest,row)=>{
    const time=parseMetadata(row.value).lastConfirmedAt;
    return time&&(!latest||time>latest)?time:latest;
  },null);
}
