import {forgetPastryAttempt,pastryAttempt} from '../shared/pastryAttempt';
import {NumericInput} from '../components/NumericInput';
import {useRef,useState} from 'react';
import {api} from '../shared/api';
import {pastryName,productionUnit,type OfficeSnapshot,type StockEntry} from '../shared/pastryDaily';
const kinds:Record<string,string>={add:'Adăugare producție',edit:'Corecție producție',cancel:'Anulare producție',goods_return:'Retur fizic fără document',order_sale:'Comandă trimisă / majorată',order_return:'Comandă redusă / retur',office_edit:'Corecție producție',invoice_sale:'Vânzare pe factură',invoice_return:'Corecție factură',stock_return:'Retur fizic',return_reversal:'Anulare retur',open:'Inventar inițial',check:'Raft verificat',lot:'Lot / corecție',hold:'Rebut semnalat',accept:'Rebut confirmat',restore:'Rebut respins',waste:'Rebut birou',employee:'Luat acasă de angajați',sale:'Vânzare neînregistrată în casă',cash_sale:'Vânzare din casa de marcat',cash_return:'Anulare vânzare din casă',other:'Altă ieșire',recount:'Corecție inventar fizic',dispatch:'Dat pe comenzi'};
export function PastryDaily({data, error, read}: {data:OfficeSnapshot; error:string; read:()=>Promise<void>}) {
 const [notice,setNotice]=useState('');
 const [selected,setSelected]=useState(''),[kind,setKind]=useState('waste'),[qty,setQty]=useState(''),[note,setNote]=useState(''),[busy,setBusy]=useState(false);
 const posting=useRef(false);
 const report=data.report, product=report.products.find(p=>p.id===selected);
 const physical=product && (report.physical?.[product.id]??product.shelf);
 const editable=data?.writer&&data.online&&report?.activeDay===report?.day&&!busy&&!error;
 async function post(entry:Omit<StockEntry,'request'|'day'>){
  if(!editable||!report||posting.current)return;
  const body={...entry,day:report.day};
  posting.current=true;setBusy(true);setNotice('');
  try{
   const attempt=pastryAttempt('pastry.office.pending',JSON.stringify(body),request=>({...body,request}));
   await api.productions.pastryPost(attempt.entry);
   attempt.confirm();
   await api.productions.acknowledgePastry(attempt.entry.request).catch(()=>{});
   setQty('');setNote('');setNotice('Înregistrat.');
   await read();
  }catch(e){setNotice(e instanceof Error?e.message:'Operația nu a fost confirmată.')}
  finally{posting.current=false;setBusy(false)}
 }
 const activeProducts=report.products.filter(p=>p.active!==false);
 const unit=(id:string)=>productionUnit(report.products.find(p=>p.id===id)?.stockUnit);
 const totals=new Map(report.totals.map(t=>[t.product,t]));
 const name=(id:string)=>{const p=report?.products.find(x=>x.id===id);return p?pastryName(p):id};
 async function reviewed(request:string){
  try{
   forgetPastryAttempt(request);
   await api.productions.acknowledgePastry(request);
   await read();
  }catch{setNotice('Nu am putut actualiza starea. Reîncarcă producția.');}
 }
 return <>
 {data.writer&&data.recoveries?.map(item=><aside key={item.request} role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
   <strong>{kinds[item.kind]??item.kind} · {name(item.product)} · {item.qty} {unit(item.product)} · {item.day}</strong>
   <p>{item.status==='pending'?'Salvată local. Se reîncearcă automat. Nu introduce din nou operațiunea.':
     item.status==='confirmed'?'Sincronizare confirmată. Operațiunea este înregistrată.':
     'Sincronizarea a fost oprită. Verifică istoricul și soldul înainte de o nouă operațiune.'}</p>
   {item.status!=='pending'&&<button type="button" className="mt-1 underline" onClick={()=>void reviewed(item.request)}>Am verificat</button>}
 </aside>)}
 <details className="overflow-x-auto rounded-xl border border-slate-200 bg-white px-5 py-4 text-sm text-slate-700 shadow-sm [&_th]:p-2 [&_td]:p-2 [&_input]:rounded-md [&_select]:rounded-md [&_select]:border [&_select]:border-slate-300 [&_select]:p-2">
 <summary className="cursor-pointer font-semibold text-slate-800">Stoc de produse finite și mișcări</summary>
 {!!report.totals.length&&<table className="my-4 w-full text-left"><thead><tr><th>Articol</th><th>Preluat</th><th>Produs în tură</th><th>Sold disponibil</th>{data.report.day===data.report.activeDay&&<th>Așteptat fizic</th>}</tr></thead><tbody>{activeProducts.flatMap(p=>totals.get(p.id)??[]).map(t=><tr key={t.product}><td>{name(t.product)} ({unit(t.product)})</td><td>{t.opening}</td><td>{report.lots.filter(l=>l.product===t.product).reduce((s,l)=>s+l.qty,0)}</td><td>{report.day===report.activeDay?(report.products.find(p=>p.id===t.product)?.shelf??t.closing):t.closing}</td>{report.day===report.activeDay&&<td>{report.physical?.[t.product]??'—'}</td>}</tr>)}</tbody></table>}
 {!!report.counts?.length&&<table className="my-4 w-full text-left"><caption className="text-left font-bold">Verificări fizice</caption><thead><tr>{['Produs','Calculat','Găsit','Diferență','Verificat de'].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>{report.counts.map(c=><tr key={c.id}><td>{name(c.product)}</td><td>{c.expected??'—'}</td><td>{c.counted}</td><td>{c.expected==null?'—':c.counted-c.expected}</td><td>{c.actor} · {new Date(c.at).toLocaleString('ro-RO')}</td></tr>)}</tbody></table>}
 {report.journal.map(e=><p key={e.id}>{name(e.product)} · {kinds[e.kind]} · {e.qty} {unit(e.product)} · variație {e.delta} · {e.actor} · {new Date(e.at).toLocaleString('ro-RO')}{e.note&&' · '+e.note}</p>)}
 {report.pending.map(e=><div key={e.id}>Rebut în așteptare · {name(e.product)} · {e.qty} {unit(e.product)} {['accept','restore'].map(k=><button key={k} className="p-2 underline" disabled={!editable} onClick={()=>void post({product:e.product,ref:e.id,kind:k,qty:e.qty})}>{k==='accept'?'Confirmă rebut':'Respinge și repune'}</button>)}</div>)}
 {data?.writer&&report.activeDay===report.day&&<form className="my-3 flex flex-wrap items-end gap-3" onSubmit={e=>{e.preventDefault();if(product)void post({product:product.id,kind:product.shelf==null?'open':kind,qty:Number(qty),expected:kind==='recount'?physical??undefined:undefined,note:note.trim()||undefined})}}>
 <label>Produs<select disabled={busy} required value={selected} onChange={e=>{setSelected(e.target.value);setQty('')}}><option value="">Alege produsul</option>{activeProducts.map(p=><option key={p.id} value={p.id}>{pastryName(p)}</option>)}</select></label>
 {product&&report.provisional?.includes(product.id)&&<p>Sold provizoriu. Confirmă inventarul prin corecție de inventar fizic.</p>}
 {product&&(product.localStock==null&&product.shelf==null?<p>Verifică asocierea din catalog și unitatea de producție înainte de inventar.</p>:<>
 {product.shelf==null?<p>Sold în VR Management: {product.localStock}. Introdu cantitatea numărată pe raft.</p>:<label>Motiv<select disabled={busy} value={kind} onChange={e=>setKind(e.target.value)}>{['waste','sale','employee','goods_return','other','recount'].map(k=><option key={k} value={k}>{kinds[k]}</option>)}</select></label>}
 <label>Cantitate ({product.stockUnit})<NumericInput disabled={busy} integer className="border w-24" required min={product.shelf==null||kind==='recount'?0:1} max={['recount','goods_return'].includes(kind)?2147483647:physical??2147483647} value={qty} onValueChange={setQty}/></label>
 <label>Observație<input disabled={busy} className="border" required={['other','recount','goods_return'].includes(kind)&&product.shelf!=null} value={note} onChange={e=>setNote(e.target.value)}/></label>
 <button className="p-2 bg-blue-700 text-white rounded" disabled={!editable}>{product.shelf==null?'Confirmă inventarul fizic':kind==='recount'?'Confirmă soldul numărat':'Înregistrează ieșirea'}</button></>)}</form>}
 <p role="status">{notice}</p></details></>;
}
