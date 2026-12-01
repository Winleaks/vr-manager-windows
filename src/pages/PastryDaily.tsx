import {NumericInput} from '../components/NumericInput';
import {useCallback,useEffect,useRef,useState} from 'react';
import {api} from '../shared/api';
import {dailyProductTotals,pastryName,type OfficeSnapshot,type StockEntry} from '../shared/pastryDaily';
const fmt=(d:string)=>d.split('-').reverse().join('.');
const kinds:Record<string,string>={open:'Inventar inițial',check:'Raft verificat',lot:'Lot / corecție',hold:'Rebut semnalat',accept:'Rebut confirmat',restore:'Rebut respins',waste:'Rebut birou',employee:'Luat acasă de angajați',sale:'Vânzare neînregistrată în casă',cash_sale:'Vânzare din casa de marcat',cash_return:'Anulare vânzare din casă',other:'Altă ieșire',recount:'Corecție inventar fizic',dispatch:'Dat pe comenzi'};
export function PastryDaily(){
 const [day,setDay]=useState(''),[data,setData]=useState<OfficeSnapshot|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [selected,setSelected]=useState(''),[kind,setKind]=useState('waste'),[qty,setQty]=useState(''),[note,setNote]=useState(''),[busy,setBusy]=useState(false);
 const seq=useRef(0),last=useRef<{signature:string;request:string}|null>(null);
 const read=useCallback(async()=>{
  const n=++seq.current;
  try{const result=await api.productions.pastryReport(day);if(n===seq.current){setData(result);setError('')}}
  catch(e){if(n===seq.current)setError(e instanceof Error?e.message:'Raport indisponibil.')}
 },[day]);
 useEffect(()=>{let stopped=false;let timer:ReturnType<typeof setTimeout>;
  async function poll(){if(!document.hidden)await read();if(!stopped)timer=setTimeout(poll,10000)}
  void poll();return()=>{stopped=true;seq.current++;clearTimeout(timer)};
 },[read]);
 const report=data?.report, product=report?.products.find(p=>p.id===selected);
 const editable=data?.writer&&data.online&&report?.activeDay===report?.day&&!busy&&!error;
 async function post(entry:Omit<StockEntry,'request'|'day'>){
  if(!editable||!report)return;
  const body={...entry,day:report.day},signature=JSON.stringify(body);
  let pending=last.current;
  try{pending=JSON.parse(sessionStorage.getItem('pastry.office.pending')||'null')??pending}catch{/* storage unavailable */}
  const request=pending?.signature===signature?pending.request:crypto.randomUUID();
  last.current={signature,request};sessionStorage.setItem('pastry.office.pending',JSON.stringify(last.current));setBusy(true);setNotice('');
  try{await api.productions.pastryPost({...body,request});last.current=null;sessionStorage.removeItem('pastry.office.pending');setQty('');setNote('');setNotice('Înregistrat.');await read()}
  catch(e){setNotice(e instanceof Error?e.message:'Operația nu a fost confirmată.')}finally{setBusy(false)}
 }
 const name=(id:string)=>{const p=report?.products.find(x=>x.id===id);return p?pastryName(p):id};
 return <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5 space-y-3">
 <div className="flex flex-wrap items-end justify-between gap-2"><div><h2 className="text-xl font-bold">Producție declarată de patiserie</h2>
 {data&&<p className="text-sm text-slate-600">{data.online?'Actualizat':'Ultima situație sincronizată'} · {new Date(data.updated).toLocaleString('ro-RO')}</p>}</div>
 <label>Livrare <input type="date" className="border rounded p-2" value={day||report?.day||''} onChange={e=>{setData(null);setDay(e.target.value);setSelected('')}}/></label><button onClick={()=>void read()}>Actualizează</button></div>
 {error&&<p role="alert">{error}</p>}{data?.syncIssue&&<p role="alert">{data.syncIssue}</p>}
 {report&&<><strong>Livrare {fmt(report.day)} · {report.lots.reduce((n,l)=>n+l.qty,0)} buc. produse</strong>
 {report.lots.length?<table className="w-full text-left"><thead><tr><th>Produs și variantă</th><th>Total lot zilnic</th><th>Înregistrări</th></tr></thead>
 <tbody>{dailyProductTotals(report.lots).map(group=><tr key={group.product}><td>{group.label}</td><td><strong>{group.qty}</strong></td>
 <td><details><summary>{group.lots.length===1?'O adăugare':group.lots.length+' adăugări'}</summary>
 {group.lots.map(l=><p key={l.id}>{l.qty} buc. · {l.worker} · {new Date(l.time).toLocaleString('ro-RO',{timeZone:'Europe/London'})}{l.revision>0?' · corectat':''}</p>)}</details></td></tr>)}</tbody></table>:<p>Niciun lot declarat pentru această livrare.</p>}
 <details><summary>Stoc de produse finite și mișcări</summary>
 {!!report.totals.length&&<table className="w-full text-left"><thead><tr><th>Articol</th><th>Preluat</th><th>Produs în tură</th><th>Sold fizic</th></tr></thead><tbody>{report.totals.map(t=><tr key={t.product}><td>{name(t.product)}</td><td>{t.opening}</td><td>{report.lots.filter(l=>l.product===t.product).reduce((s,l)=>s+l.qty,0)}</td><td>{t.closing}</td></tr>)}</tbody></table>}
 {report.journal.map(e=><p key={e.id}>{name(e.product)} · {kinds[e.kind]} · {e.qty} buc. · variație {e.delta} · {e.actor} · {new Date(e.at).toLocaleString('ro-RO')}{e.note&&' · '+e.note}</p>)}
 {report.pending.map(e=><div key={e.id}>Rebut în așteptare · {name(e.product)} · {e.qty} buc. {['accept','restore'].map(k=><button key={k} className="p-2 underline" disabled={!editable} onClick={()=>void post({product:e.product,ref:e.id,kind:k,qty:e.qty})}>{k==='accept'?'Confirmă rebut':'Respinge și repune'}</button>)}</div>)}
 {data?.writer&&report.activeDay===report.day&&<form className="my-3 flex flex-wrap items-end gap-3" onSubmit={e=>{e.preventDefault();if(product)void post({product:product.id,kind:product.shelf==null?'open':kind,qty:Number(qty),expected:kind==='recount'?product.shelf??undefined:undefined,note:note.trim()||undefined})}}>
 <label>Produs<select required value={selected} onChange={e=>{setSelected(e.target.value);setQty('')}}><option value="">Alege produsul</option>{report.products.map(p=><option key={p.id} value={p.id}>{pastryName(p)}</option>)}</select></label>
 {product&&(product.localStock==null?<p>Verifică asocierea din catalog și unitatea de producție înainte de inventar.</p>:<>
 {product.shelf==null?<p>Sold în VR Management: {product.localStock}. Introdu cantitatea numărată pe raft.</p>:<label>Motiv<select value={kind} onChange={e=>setKind(e.target.value)}>{['waste','sale','employee','other','recount'].map(k=><option key={k} value={k}>{kinds[k]}</option>)}</select></label>}
 <label>Cantitate ({product.stockUnit})<NumericInput integer className="border w-24" required min={product.shelf==null||kind==='recount'?0:1} max={kind==='recount'?2147483647:product.shelf??2147483647} value={qty} onValueChange={setQty}/></label>
 <label>Observație<input className="border" required={['other','recount'].includes(kind)&&product.shelf!=null} value={note} onChange={e=>setNote(e.target.value)}/></label>
 <button className="p-2 bg-blue-700 text-white rounded" disabled={!editable}>{product.shelf==null?'Confirmă inventarul fizic':kind==='recount'?'Confirmă soldul numărat':'Înregistrează ieșirea'}</button></>)}</form>}
 <p role="status">{notice}</p></details></>}
 </section>;
}
