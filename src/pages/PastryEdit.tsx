import {pastryAttempt} from '../shared/pastryAttempt';
import {NumericInput} from '../components/NumericInput';
import {useEffect,useRef,useState} from 'react';
import {api} from '../shared/api';
import {pastryName,productionUnit,shiftDate,type EditRequest,type PastryReport} from '../shared/pastryDaily';

export function PastryEdit({initial,product,manual,close,refresh}:{initial:PastryReport;product:string;manual:number;close:()=>void;refresh:()=>Promise<void>}) {
  const [source,setSource]=useState(initial);
  const [target,setTarget]=useState<PastryReport|null>(initial);
  const [action,setAction]=useState<'edit'|'cancel'>('edit');
  const [id,setId]=useState(product);
  const [day,setDay]=useState(shiftDate(initial.day,-1));
  const [qty,setQty]=useState(String(initial.states?.[product]?.qty??0));
  const [reason,setReason]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [reload,setReload]=useState(0);
  const submitting=useRef(false);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal()},[]);
  useEffect(()=>{
    let valid=true;
    const dest=day && shiftDate(day,1);
    if(dest===source.day){setTarget(source);return}
    setTarget(null);
    if(dest) void api.productions.pastryReport(dest).then(result=>{
      if(valid && result.online)setTarget(result.report);
      else if(valid)setError('Raportul destinației este offline.');
    }).catch(()=>{if(valid)setError('Destinația nu a putut fi verificată.')});
    return ()=>{valid=false};
  },[day,source,reload]);
  const fromId=product, from=source.states?.[fromId], to=target?.states?.[id];
  const moved=product!==id || initial.day!==target?.day;
  async function save(){
    if(!target||!from||!to||busy||submitting.current||!reason.trim())return;
    if(source.products.find(p=>p.id===product)?.stockUnit!==target.products.find(p=>p.id===id)?.stockUnit){setError('Alege un produs cu aceeași unitate de producție.');return}
    const body={action,day:source.day,product:fromId,toDay:target.day,toProduct:id,
      qty:action==='cancel'?0:Number(qty),reason:reason.trim(),version:from.version,targetVersion:to.version};
    const signature=JSON.stringify([action,source.day,fromId,target.day,id,body.qty,body.reason]);
    let attempt;
    try{
      attempt=pastryAttempt<EditRequest>('pastry.edit.pending',signature,request=>({...body,request}));
    }catch{setError('Nu s-a putut păstra identificatorul operațiunii. Verifică stocarea locală.');return;}
    const {entry,confirm:clearAttempt}=attempt;
    submitting.current=true;
    setBusy(true);setError('');
    try{
      await api.productions.pastryEdit(entry);
      clearAttempt();await api.productions.acknowledgePastry(entry.request).catch(()=>{});await refresh();close();
    }catch(e){
      setError(e instanceof Error?e.message:'Operația nu a fost confirmată.');
      try{const result=await api.productions.pastryReport(initial.day);
        if(result.online){
          if(result.report.edits?.some(edit=>edit.id===entry.request)){clearAttempt();await api.productions.acknowledgePastry(entry.request).catch(()=>{});await refresh();close();return}
          if(e instanceof Error && e.message.includes('reconfirmă')) clearAttempt();
          setSource(result.report);setReload(n=>n+1);
        }
      }catch{/* Retain the exact request for a safe retry. */}
    }finally{submitting.current=false;setBusy(false)}
  }
  const field='w-full rounded-lg border border-slate-300 p-2';
  return <dialog ref={dialog} onCancel={e=>{e.preventDefault();if(!busy)close()}} className="fixed inset-0 m-auto w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl backdrop:bg-slate-900/50">
    <form onSubmit={e=>{e.preventDefault();void save()}} className="space-y-3">
      <h2 className="text-xl font-bold">Editează declarația</h2>
      {product&&<p>Patiserie: {from?.qty} {productionUnit(source.products.find(p=>p.id===product)?.stockUnit)}{manual>0&&' · Înregistrat manual: '+manual}</p>}
      <fieldset disabled={busy} className="space-y-3">
        <label className="block">Produs și variantă<select className={field} required value={id} disabled={action==='cancel'} onChange={e=>setId(e.target.value)}>
          <option value="">Alege produsul</option>{source.products.filter(p=>p.active!==false).map(p=><option key={p.id} value={p.id}>{pastryName(p)}</option>)}</select></label>
        {product&&<label className="block">Ziua producției<input className={field} required type="date" max={shiftDate(initial.officeLastDay??initial.activeDay,-1)} disabled={action==='cancel'} value={day} onChange={e=>setDay(e.target.value)}/></label>}
        {action!=='cancel'&&<label className="block">Total corectat ({productionUnit(source.products.find(p=>p.id===id)?.stockUnit)})<NumericInput className={field} required integer min={1} value={qty} onValueChange={setQty}/></label>}
        {moved&&to&&qty&&<p>Total la destinație: {to.qty+Number(qty)} {productionUnit(target?.products.find(p=>p.id===id)?.stockUnit)}</p>}
        <label className="block">Motivul modificării<textarea className={field} required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        {product&&<label className="flex items-center gap-2"><input type="checkbox" checked={action==='cancel'} onChange={e=>{setAction(e.target.checked?'cancel':'edit');setDay(shiftDate(initial.day,-1));setId(product)}}/> Anulează declarația</label>}
      </fieldset>
      {error&&<p role="alert" className="text-red-700">{error}</p>}
      <div className="flex justify-end gap-3"><button type="button" disabled={busy} onClick={close}>Închide</button>
      <button disabled={busy||!reason.trim()||!from||!to} className="rounded-lg bg-blue-600 px-4 py-2 text-white disabled:opacity-50">Salvează</button></div>
    </form></dialog>;
}
