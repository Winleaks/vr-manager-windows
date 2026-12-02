export interface PastryProduct {id:string;name:string;variant:string|null;shelf:number|null;localStock?:number|null;stockUnit:string;unit?:string}
export interface PastryLot {id:string;product:string;name:string;variant:string|null;qty:number;worker:string;time:string;revision:number}
export interface PastryEvent {id:string;product:string;kind:string;qty:number;delta:number;actor:string;note:string|null;ref:string|null;at:string}
export interface DeclarationState {qty:number; version:string}
export interface OfficeEdit {id:string;day:string;product:string;before:number;after:number;reason:string;action:'add'|'edit'|'cancel';fromDay:string;toDay:string;fromProduct:string;toProduct:string;at:string}
export interface EditRequest {request:string;action:OfficeEdit['action'];day:string;product:string;toDay:string;toProduct:string;qty:number;reason:string;version:string;targetVersion:string}
export interface ShelfCount {id:string;product:string;counted:number;expected:number|null;actor:string;at:string}
export interface PastryReport {provisional?:string[];aliases?:Record<string,string>;physical?:Record<string,number>;edits?:OfficeEdit[];states?:Record<string,DeclarationState>;counts?:ShelfCount[];day:string;activeDay:string;products:PastryProduct[];lots:PastryLot[];journal:PastryEvent[];pending:PastryEvent[];totals:{product:string;opening:number;closing:number}[]}
export interface OfficeSnapshot {report:PastryReport;updated:string;online:boolean;writer:boolean;syncIssue?:string}
export interface StockEntry {day:string;product:string;kind:string;qty:number;request:string;ref?:string;note?:string;expected?:number}
const buns:Record<string,string>={'34741e4d-227b-4f5a-9fb2-78f99bf1a069':'Chifle fără mac 6x85g','3ecb8e08-8f69-4888-8d86-d3b9eb750f34':'Chifle cu mac 6x85g'};
export function pastryName(p:{product?:string;id:string;name:string;variant:string|null}){
 return buns[p.product??p.id]??[p.name,p.variant].filter(Boolean).join(' · ');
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

export interface ManualProduction {
  finished_product_id: number;
  external_product_id: string | null;
  production_date: string;
  product_name: string;
  production_unit: string;
  quantity_produced: number;
  notes: string | null;
}

interface ProductionRow {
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
  function add(id: string, label: string, unit: string, qty: number, pastry: boolean, note?: string | null) {
    const key = JSON.stringify([id, unit.trim().toLowerCase()]);
    const row = rows.get(key) ?? { key, label, unit, quantity: 0, notes: [] as string[], pastry: false, manual: false };
    row.quantity += qty;
    if (pastry) { row.pastry = true; (row as ProductionRow).pastryProduct = id.slice('catalog:'.length); }
    else row.manual = true;
    if (note?.trim() && !row.notes.includes(note.trim())) row.notes.push(note.trim());
    rows.set(key, row);
  }

  if (report && shiftDate(report.day, -1) === day) {
    const units = new Map(report.products.map(product => [product.id, product.stockUnit]));
    for (const group of dailyProductTotals(report.lots)) {
      if (group.qty > 0 || report.edits?.some(edit => edit.product===group.product)) add('catalog:' + group.product, group.label, units.get(group.product) || 'buc', group.qty, true);
    }
  }
  for (const entry of manual) {
    if (entry.production_date !== day) continue;
    const id = entry.external_product_id ? 'catalog:' + entry.external_product_id : 'local:' + entry.finished_product_id;
    add(id, entry.product_name, entry.production_unit, entry.quantity_produced, false, entry.notes);
  }
  return [...rows.values()].sort((a, b) => a.label.localeCompare(b.label, 'ro'));
}
