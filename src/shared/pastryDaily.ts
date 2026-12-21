export interface PastryProduct {id:string;active?:boolean;displayOrder?:number|null;name:string;variant:string|null;shelf:number|null;localStock?:number|null;stockUnit:string;unit?:string}
export interface PastryLot {id:string;product:string;name:string;variant:string|null;qty:number;worker:string;time:string;revision:number}
export interface PastryEvent {id:string;product:string;kind:string;qty:number;delta:number;actor:string;note:string|null;ref:string|null;at:string}
export interface DeclarationState {qty:number; version:string}
export interface OfficeEdit {id:string;day:string;product:string;before:number;after:number;reason:string;action:'add'|'edit'|'cancel';fromDay:string;toDay:string;fromProduct:string;toProduct:string;at:string}
export interface EditRequest {request:string;action:OfficeEdit['action'];day:string;product:string;toDay:string;toProduct:string;qty:number;reason:string;version:string;targetVersion:string}
export interface ShelfCount {id:string;product:string;counted:number;expected:number|null;actor:string;at:string}
export interface PastryReport {officeLastDay?:string;saleAliases?:Record<string,string>|null;familyCatalog?:boolean;factors?:Record<string,number>|null;provisional?:string[];aliases?:Record<string,string>;physical?:Record<string,number>;edits?:OfficeEdit[];states?:Record<string,DeclarationState>;counts?:ShelfCount[];day:string;activeDay:string;products:PastryProduct[];lots:PastryLot[];journal:PastryEvent[];pending:PastryEvent[];totals:{product:string;opening:number;closing:number}[]}
export interface PastryNotice {request:string;status:'pending'|'confirmed'|'review';day:string;product:string;qty:number;kind:string}
export interface OfficeSnapshot {recoveries?:PastryNotice[];report:PastryReport;updated:string;online:boolean;writer:boolean;syncIssue?:string}
export interface StockEntry {day:string;product:string;kind:string;qty:number;request:string;ref?:string;note?:string;expected?:number}
export function productionUnit(unit?:string) {
  return ({piece:'buc.',pack:'pach.',g:'g'} as Record<string,string>)[unit??''] ?? unit ?? 'buc.';
}
export function pastryName(p:{product?:string;id:string;name:string;variant:string|null}){
 return [p.name,p.variant].filter(Boolean).join(' · ');
}

/** The report is scoped to one delivery date. Each entry is the current revision of a lot. */
export function dailyProductTotals(lots:PastryLot[]){
 const groups=new Map<string,{product:string;label:string;qty:number;lots:PastryLot[]}>();
 for(const lot of lots){
  let group=groups.get(lot.product);
  if(!group){group={product:lot.product,label:pastryName(lot),qty:0,lots:[]};groups.set(lot.product,group)}
  group.qty+=lot.qty;
  group.lots.push(lot);
 }
 return [...groups.values()].sort((a,b)=>a.label.localeCompare(b.label,'ro'));
}

/** Shift dates are calendar dates. UTC arithmetic avoids DST and host timezone offsets. */
export function shiftDate(day: string, offset: -1 | 1) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export function officeProductionDay(now=new Date()) {
  const londonDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  return shiftDate(londonDay,-1);
}

export interface ManualProduction {
  active?:number;
  display_order?:number|null;
  finished_product_id: number;
  external_product_id: string | null;
  production_date: string;
  product_name: string;
  production_unit: string;
  quantity_produced: number;
  notes: string | null;
}

interface ProductionRow {
  order:number;
  key: string;
  label: string;
  unit: string;
  quantity: number;
  notes: string[];
  pastry: boolean;
  manual: boolean;
  pastryProduct?:string;
}

export function productionRows(day: string, report: PastryReport | undefined, manual: ManualProduction[]) {
  const rows = new Map<string, ProductionRow>();
  const catalog=new Map(report?.products.map(p=>[p.id,p]));
  function add(id: string, label: string, unit: string, qty: number, pastry: boolean, note?: string | null, order=Number.MAX_SAFE_INTEGER) {
    const key = JSON.stringify([id, unit.trim().toLowerCase()]);
    const row = rows.get(key) ?? { key, order, label, unit, quantity: 0, notes: [] as string[], pastry: false, manual: false };
    row.quantity += qty;
    row.order=Math.min(row.order,order);
    if (pastry) { row.pastry = true; (row as ProductionRow).pastryProduct = id.slice('catalog:'.length); }
    else row.manual = true;
    if (note?.trim() && !row.notes.includes(note.trim())) row.notes.push(note.trim());
    rows.set(key, row);
  }

  if (report && shiftDate(report.day, -1) === day) {
    const units = new Map(report.products.map(product => [product.id, product.stockUnit]));
    for (const group of dailyProductTotals(report.lots)) {
      const p=catalog.get(group.product);
      if(p?.active===false) continue;
      if (group.qty > 0 || report.edits?.some(edit => edit.product===group.product)) add('catalog:' + group.product, p?pastryName(p):group.label, units.get(group.product) || 'buc', group.qty, true,null,p?.displayOrder??undefined);
    }
  }
  for (const entry of manual) {
    if (entry.production_date !== day) continue;
    const sku=entry.external_product_id;
    const family=sku && (report?.aliases?.[sku]??sku);
    const p=family?catalog.get(family):undefined;
    if(p?.active===false || (!p && entry.active===0)) continue;
    const id = family ? 'catalog:' + family : 'local:' + entry.finished_product_id;
    const inGrams=p?.stockUnit==='g';
    const amount=inGrams && entry.production_unit.toLowerCase()==='kg' ? entry.quantity_produced*1000 : entry.quantity_produced;
    // The office records weighed production in grams; only retail documents use pack weights.
    add(id,p?pastryName(p):entry.product_name,inGrams?'g':entry.production_unit,amount,false,entry.notes,p?.displayOrder??entry.display_order??undefined);
  }
  return [...rows.values()].sort((a, b) => a.order-b.order || a.label.localeCompare(b.label, 'ro'));
}
