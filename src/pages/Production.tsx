import { useProductCatalog } from '../hooks/useProductCatalog';
import {productionUnit,officeProductionDay} from '../shared/pastryDaily';
import {registerPastryProduction} from './registerPastryProduction';
import {PastryEdit} from './PastryEdit';
import {PastryDaily} from './PastryDaily';
import { notify } from '../utils/feedback';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { api } from '../shared/api';
import { Plus, RefreshCw, Factory } from 'lucide-react';
import { pastryName, productionRows, shiftDate, type ManualProduction, type OfficeSnapshot } from '../shared/pastryDaily';
import { NumericInput } from '../components/NumericInput';

function searchText(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export default function Production() {
  const [productions, setProductions] = useState<ManualProduction[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const [selectedDay, setSelectedDay] = useState(()=>officeProductionDay());
  const [snapshot, setSnapshot] = useState<OfficeSnapshot | null>(null);
  const [reportError, setReportError] = useState('');
  const [manualError, setManualError] = useState('');
  const [manualLoaded, setManualLoaded] = useState(false);
  const [isWriter, setIsWriter] = useState(false);
  const [edit,setEdit]=useState<{initial:OfficeSnapshot['report'];product:string;manual:number}|null>(null);
  const canEdit=isWriter && snapshot?.online && !!snapshot.report.states && !reportError;
  const [saving, setSaving] = useState(false);
  const [productionDate, setProductionDate] = useState('');
  const request = useRef(0);
  const day = selectedDay;
  const rows = productionRows(day, snapshot?.report, productions);

  const read = useCallback(async () => {
    const seq = ++request.current;
    try {
      const next = await api.productions.pastryReport(shiftDate(selectedDay, 1));
      if (seq === request.current) {
        setSnapshot(next);
        setReportError('');
      }
    } catch (error) {
      if (seq === request.current) setReportError(error instanceof Error ? error.message : 'Raport indisponibil.');
    }
  }, [selectedDay]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!document.hidden) await read();
      if (!stopped) timer = setTimeout(poll, 10000);
    }
    void poll();
    const invalidate = () => { request.current++; };
    return () => { stopped = true; invalidate(); clearTimeout(timer); };
  }, [read]);

  function selectDay(value: string) {
    request.current++;
    setSnapshot(null);
    setReportError('');
    setSelectedDay(value || officeProductionDay());
  }
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState([{ finished_product_id: '', quantity_produced: '1', search: '' }]);

  const {catalog, failed: catalogFailed, retry} = useProductCatalog('production', isModalOpen);
  const choices = React.useMemo(() => {
    if (!catalog) return [];
    const products = snapshot?.report.products ?? [];
    const options = products.map(p => ({
      value:'pastry:'+p.id, label:pastryName(p), unit:p.stockUnit, order:p.displayOrder,
      terms:searchText(pastryName(p)),
    }));
    const families = new Map(options.map(option => [option.value.slice(7), option]));
    for (const fp of catalog.products) {
      const mapped = snapshot?.report.aliases?.[fp.external_product_id] || fp.pastry_product_id;
      const family = families.get(mapped || fp.external_product_id);
      const terms = searchText([fp.name_ro, fp.name].filter(Boolean).join(' '));
      if (family) {
        family.terms += ' ' + terms;
        continue;
      }
      // Never post a managed product as a local recipe when its report is missing.
      if (!mapped) options.push({value:String(fp.id), label:fp.name_ro || fp.name, unit:fp.production_unit, order:fp.display_order, terms});
    }
    return options.sort((a,b) => (a.order??Infinity)-(b.order??Infinity)||a.label.localeCompare(b.label,'ro'));
  }, [catalog, snapshot]);
  const hasPastry=items.some(item=>item.finished_product_id.startsWith('pastry:'));
  const [saveError,setSaveError]=useState('');

  useEffect(() => {
    void api.system.getDeviceRole().then(device => setIsWriter(device.role === 'writer')).catch(() => setIsWriter(false));
  }, []);

  const manualRequest = useRef(0);
  const loadData = useCallback(async () => {
    const id = ++manualRequest.current;
    try {
      const entries = await api.productions.getAll(day);
      if (id !== manualRequest.current) return;
      setProductions(entries);
      setManualLoaded(true);
      setManualError('');
    } catch {
      if (id !== manualRequest.current) return;
      setManualError('Producția manuală nu a putut fi încărcată.');
    }
  }, [day]);

  useEffect(() => {
    setManualLoaded(false);
    setProductions([]);
    void loadData();
    return () => { manualRequest.current += 1; };
  }, [loadData]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catalog) return;
    if (items.some(item => !choices.some(p => p.value === item.finished_product_id))) {
      setSaveError('Verifică produsele selectate. Lista a fost actualizată.');
      return;
    }
    const validItems = items.filter(i => i.finished_product_id);
    if (validItems.length === 0) {
      notify("Selectați cel puțin un produs finit!");
      return;
    }

    if (saving) return;
    if(validItems.some(i=>!Number.isFinite(Number(i.quantity_produced))||Number(i.quantity_produced)<=0||
      (i.finished_product_id.startsWith('pastry:')&&!Number.isSafeInteger(Number(i.quantity_produced))))){
      setSaveError('Introdu cantități pozitive. Folosește cantități întregi în unitatea de producție afișată.');return;
    }
    if(hasPastry&&!notes.trim()){setSaveError('Completează motivul înregistrării.');return}
    setSaveError('');
    setSaving(true);
    let saved = 0;
    try {
      for (const item of validItems) {
        const qty=Number(item.quantity_produced);
        if(item.finished_product_id.startsWith('pastry:')){
          await registerPastryProduction(item.finished_product_id.slice(7),productionDate,qty,notes.trim());
        }else{
          await api.productions.add(Number(item.finished_product_id),qty,productionDate,notes.trim());
        }
        saved++;
      }
      setIsModalOpen(false);
      if (day !== productionDate) selectDay(productionDate);
      notify("Producția a fost înregistrată.");
    } catch (err: any) {
      const message=String(err.message || 'Producția nu a putut fi înregistrată.').replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'');
      setSaveError((saved ? 'Produsele deja salvate au fost scoase din formular. ' : '')+message);
      if (saved) setItems(validItems.slice(saved));
    } finally {
      if (saved !== validItems.length || day === productionDate) await Promise.all([loadData(),read()]);
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-slate-800">Producție zilnică</h1>
      <section aria-label="Producția zilei" className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-sm font-medium text-slate-700">Ziua producției
              <input type="date" value={day} onChange={e => selectDay(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-800 focus:ring-2 focus:ring-blue-500" />
            </label>
            <button type="button" aria-label="Actualizează producția" title="Actualizează producția"
              onClick={() => { void read(); void loadData(); }}
              className="rounded-lg border border-slate-300 p-2.5 text-slate-600 hover:bg-slate-50"><RefreshCw size={16}/></button>
          </div>
          {isWriter && <button type="button" disabled={!day || !manualLoaded}
            onClick={() => {
              setProductionDate(day);
              setNotes('');setSaveError('');
              setItems([{ finished_product_id: '', quantity_produced: '1', search: '' }]);
              if (!snapshot || reportError) void read();
              setIsModalOpen(true);
            }}
            className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50">
            <Factory size={18}/> Înregistrează producție
          </button>}
        </div>
        {snapshot && <p className="px-4 py-2 text-xs text-slate-500">
          {snapshot.online ? 'Actualizat' : 'Ultima situație sincronizată'} · {new Date(snapshot.updated).toLocaleString('ro-RO')}
        </p>}
        {[reportError, manualError, snapshot?.syncIssue].filter(Boolean).map(message =>
          <p key={message} role="alert" className="bg-amber-50 px-4 py-2 text-sm text-amber-900">{message}</p>)}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-y border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
              <tr>{['Data', 'Produs finit', 'Cantitate', 'UM', 'Note', 'Status'].map((heading, index) =>
                <th key={heading} scope="col" className={index === 2 ? 'px-4 py-3 text-right' : 'px-4 py-3'}>{heading}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(row => {
                const history=snapshot?.report.edits?.filter(e=>e.product===row.pastryProduct)??[];
                const last=history.at(-1);
                return <tr key={row.key} className="hover:bg-slate-50">
                <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-600">{day.split('-').reverse().join('.')}</td>
                <th scope="row" className="px-4 py-3 font-semibold text-slate-800">{row.label}</th>
                <td className="px-4 py-3 text-right font-semibold tabular-nums">{row.quantity.toLocaleString('ro-RO')}</td>
                <td className="px-4 py-3 text-slate-600">{productionUnit(row.unit)}</td>
                <td className="max-w-xs break-words px-4 py-3 text-slate-600">{[...row.notes,last?.reason].filter(Boolean).join(' · ') || '—'}</td>
                <td className="px-4 py-3"><span className="inline-block rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
                  {last ? (last.after===0?'Anulat':last.action==='add'?'Adăugat de birou':'Corectat') : row.pastry && row.manual ? 'Patiserie și manual' : row.pastry ? 'Declarat de patiserie' : 'Înregistrat manual'}
                </span>{last&&<details className="mt-1 text-xs"><summary className="cursor-pointer">Modificări</summary>{history.map(h=><p className="my-2" key={h.id}>{new Date(h.at).toLocaleString('ro-RO')} · Birou VR Management · {h.before} → {h.after} · {h.reason}
                  {h.fromDay!==h.toDay&&' · '+shiftDate(h.fromDay,-1).split('-').reverse().join('.')+' → '+shiftDate(h.toDay,-1).split('-').reverse().join('.')}
                  {h.fromProduct!==h.toProduct&&' · '+[h.fromProduct,h.toProduct].map(id=>{const p=snapshot?.report.products.find(p=>p.id===id);return p?[p.name,p.variant].filter(Boolean).join(' '):id}).join(' → ')}</p>)}</details>}
                  {canEdit&&snapshot&&row.pastryProduct&&!!snapshot.report.states?.[row.pastryProduct]?.qty&&<button className="ml-2 text-blue-700" onClick={()=>setEdit({initial:snapshot.report,product:row.pastryProduct!,manual:row.quantity-(snapshot.report.states?.[row.pastryProduct!]?.qty??0)})}>Editează</button>}</td>
              </tr>})}
              {!rows.length && <tr><td colSpan={6} className="p-8 text-center text-slate-500" role="status">
                {reportError || manualError ? 'Date incomplete pentru ziua producției.' : snapshot && manualLoaded ?
                  'Nicio producție pentru această zi.' : 'Se încarcă producția…'}
              </td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      {snapshot && <PastryDaily key={snapshot.report.day} data={snapshot} error={reportError} read={read}/>}
      {edit&&<PastryEdit {...edit} close={()=>setEdit(null)} refresh={read}/>}
      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div role="dialog" aria-modal="true" aria-label="Înregistrare producție" className="bg-white rounded-xl shadow-xl w-full max-w-md max-h-full overflow-y-auto">
            <div className="flex justify-between items-center p-6 border-b border-slate-100">
              <h2 className="text-xl font-bold text-slate-800">Înregistrare Producție</h2>
              <button aria-label="Închide" disabled={saving} onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                &times;
              </button>
            </div>
            {catalogFailed ? <p className="p-6" role="alert">Catalogul nu a putut fi încărcat. <button className="underline" onClick={retry}>Reîncearcă</button></p> :
             !catalog ? <p className="p-6" role="status">Se încarcă produsele…</p> :
            <form onSubmit={handleSave} className="p-6 space-y-4"><fieldset disabled={saving} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Data Producției</label>
                <input
                  type="date" required
                  value={productionDate} onChange={e => setProductionDate(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg p-2.5 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>

              {(!snapshot || reportError || !snapshot.online) && <div role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                {reportError || (!snapshot ? 'Se încarcă produsele de patiserie…' : 'Lista de patiserie este offline. Reconectează calculatorul pentru înregistrare.')}
                <button type="button" className="ml-2 underline" onClick={() => void read()}>Reîncarcă lista</button>
              </div>}
              <div className="space-y-3">
                <div className="flex justify-between items-center">
                  <label className="block text-sm font-medium text-slate-700">Produse Fabricate</label>
                  <button
                    type="button"
                    onClick={() => setItems([...items, { finished_product_id: '', quantity_produced: '1', search: '' }])}
                    className="text-blue-600 hover:text-blue-700 text-sm font-medium flex items-center gap-1"
                  >
                    <Plus size={16} /> Adaugă produs
                  </button>
                </div>

                {items.map((item, index) => {
                  const words = searchText(item.search).split(' ');
                  const matches = choices.filter(p => words.every(word => p.terms.includes(word)));
                  return (
                  <div key={index} className="flex gap-3 items-end p-3 bg-slate-50 border border-slate-100 rounded-lg">
                    <div className="min-w-0 flex-1">
                      <input type="search" placeholder="Caută produs sau variantă" aria-label={`Caută produsul ${index+1}`}
                        className="mb-2 w-full rounded-lg border border-slate-300 p-2 text-sm"
                        value={item.search} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}
                        onChange={e => setItems(items.map((row,i) => i === index
                          ? {...row, search:e.target.value, finished_product_id:''} : row))} />
                      <select aria-label={`Produs fabricat ${index+1}`}
                        size={item.search && matches.length ? Math.min(matches.length+1,5) : 1}
                        required
                        value={item.finished_product_id}
                        onChange={e => {
                          const newItems = [...items];
                          newItems[index] = {...item, finished_product_id:e.target.value, search:''};
                          setItems(newItems);
                        }}
                        className="w-full border border-slate-300 rounded-lg p-2 focus:ring-2 focus:ring-blue-500 outline-none bg-white text-sm"
                      >
                        <option value="">{matches.length ? '-- Produs --' : 'Niciun produs găsit'}</option>
                        {matches.map(p=><option key={p.value} value={p.value}>{p.label} ({productionUnit(p.unit)})</option>)}
                      </select>
                    </div>
                    <div className="w-24">
                      <NumericInput
                        integer={item.finished_product_id.startsWith('pastry:')} decimalScale={2} required placeholder="Cant"
                        value={item.quantity_produced}
                        onValueChange={quantity => {
                          const newItems = [...items];
                          newItems[index].quantity_produced = quantity;
                          setItems(newItems);
                        }}
                        className="w-full border border-slate-300 rounded-lg p-2 focus:ring-2 focus:ring-blue-500 outline-none text-sm"
                      />
                    </div>
                    {items.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const newItems = items.filter((_, i) => i !== index);
                          setItems(newItems);
                        }}
                        className="text-red-500 hover:text-red-700 p-2 font-bold mb-1"
                      >
                        &times;
                      </button>
                    )}
                  </div>
                );})}
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">{hasPastry?'Motivul înregistrării':'Note (opțional)'}</label>
                <textarea
                  required={hasPastry} maxLength={hasPastry?500:undefined} aria-label={hasPastry?'Motivul înregistrării':'Note'} value={notes} onChange={e => setNotes(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg p-2.5 focus:ring-2 focus:ring-blue-500 outline-none h-20"
                />
              </div>
              {saveError&&<p role="alert" className="text-red-700">{saveError}</p>}
              <div className="pt-4 border-t border-slate-100 flex justify-end gap-3">
                <button type="button" disabled={saving} onClick={() => setIsModalOpen(false)} className="px-4 py-2 text-slate-600 hover:bg-slate-100 rounded-lg font-medium transition-colors">
                  Anulează
                </button>
                <button disabled={saving} type="submit" className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-2 rounded-lg font-medium transition-colors shadow-sm">
                  Înregistrează
                </button>
              </div>
              </fieldset>
            </form>}
          </div>
        </div>
      )}
    </div>
  );
}
