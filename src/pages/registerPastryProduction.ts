import {api} from '../shared/api';
import {shiftDate,type EditRequest} from '../shared/pastryDaily';

export async function registerPastryProduction(product:string, productionDay:string, qty:number, reason:string) {
  const day=shiftDate(productionDay,1);
  const key='pastry.production.pending.'+JSON.stringify([product,day,qty,reason]);
  const snapshot=await api.productions.pastryReport(day);
  if(!snapshot.writer || !snapshot.online) throw Error('Pentru a înregistra patiseria, conectează calculatorul principal la internet.');
  const state=snapshot.report.states?.[product];
  if(!state || snapshot.report.day!==day) throw Error('Produsul sau ziua nu mai este disponibilă. Actualizează producția.');
  if(day>(snapshot.report.officeLastDay??snapshot.report.activeDay))throw Error('Ziua de producție selectată nu a început încă.');
  const saved=sessionStorage.getItem(key);
  const entry:EditRequest=saved?JSON.parse(saved):{request:crypto.randomUUID(),action:'add',day,product,toDay:day,toProduct:product,
    qty,reason,version:state.version,targetVersion:state.version};
  if(!snapshot.report.edits?.some(edit=>edit.id===entry.request)){
    sessionStorage.setItem(key,JSON.stringify(entry));
    try{await api.productions.pastryEdit(entry)}
    catch(error){
      if(error instanceof Error && error.message.includes('reconfirmă')) sessionStorage.removeItem(key);
      throw error;
    }
  }
  sessionStorage.removeItem(key);
  await api.productions.acknowledgePastry(entry.request).catch(()=>{});
}
