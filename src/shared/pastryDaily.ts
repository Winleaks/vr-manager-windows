export interface PastryProduct {id:string;name:string;variant:string|null;shelf:number|null;localStock?:number|null;stockUnit:string;unit?:string}
export interface PastryLot {id:string;product:string;name:string;variant:string|null;qty:number;worker:string;time:string;revision:number}
export interface PastryEvent {id:string;product:string;kind:string;qty:number;delta:number;actor:string;note:string|null;ref:string|null;at:string}
export interface PastryReport {day:string;activeDay:string;products:PastryProduct[];lots:PastryLot[];journal:PastryEvent[];pending:PastryEvent[];totals:{product:string;opening:number;closing:number}[]}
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
