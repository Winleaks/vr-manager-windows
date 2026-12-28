import { useRef, useState } from 'react';
import { ArrowRightLeft } from 'lucide-react';
import type { Issuer, TransferRequest } from '../../electron/creditTransfer';

const names = { goodness: 'The Goodness Baker Ltd', vatra: 'Vatra Românească Ltd' };
const money = (pence: number) => '£' + (pence / 100).toFixed(2);
type Balance = { issuerCode: Issuer; available: number };

export function CreditTransfer({ company, rows, preferred, save }: {
  company: string; rows: Balance[]; preferred?: string; save: (request: TransferRequest) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [value,setValue] = useState('');
  const [from,setFrom] = useState<Issuer>('goodness');
  const [operationId,setOperationId] = useState(() => crypto.randomUUID());
  const [balances,setBalances] = useState({goodness:0,vatra:0});
  const to = from === 'goodness' ? 'vatra' : 'goodness';
  const amount = /^\d+(?:[.,]\d{1,2})?$/.test(value) ? Math.round(Number(value.replace(',','.')) * 100) : 0;
  const valid = amount > 0 && amount <= balances[from];
  function open() {
    const read = (code: Issuer) => Math.round((rows.find(row => row.issuerCode === code)?.available ?? 0) * 100);
    const current = { goodness:read('goodness'), vatra:read('vatra') };
    setBalances(current);
    setFrom(current.vatra && (preferred === 'vatra' || !current.goodness) ? 'vatra' : 'goodness');
    setOperationId(crypto.randomUUID());
    setValue('');
    setError('');
    dialog.current?.showModal();
  }
  async function submit() {
    if (pending.current || !valid) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await save({ operationId, from, balances, amountPence: amount });
      dialog.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verifică soldurile înainte de a reîncerca.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return <>
    <button type="button" disabled={!rows.some(row => row.available > 0)} onClick={open}
      className="mt-3 inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50">
      <ArrowRightLeft size={16}/> Transferă credit
    </button>
    <dialog ref={dialog} aria-label="Transferă credit" onCancel={event => { if (pending.current) event.preventDefault(); }}
      className="m-auto w-[min(94vw,30rem)] rounded-2xl bg-white p-6 text-left text-slate-900 shadow-xl backdrop:bg-slate-950/50">
      <h2 className="text-xl font-bold">Transferă credit</h2>
      <p className="mb-4 text-sm text-slate-600">{company}</p>
      <fieldset disabled={busy} className="space-y-4 text-sm">
        <div className="rounded-xl bg-slate-50 p-4">
          <div className="flex items-center justify-between"><span>De la</span>
            <button type="button" className="font-semibold text-indigo-700" onClick={() => {setFrom(to); setValue(''); setError('');}}>Inversează sensul</button>
          </div>
          <strong>{names[from]}</strong>
          <p className="mt-3">Către</p><strong>{names[to]}</strong>
        </div>
        <div className="block font-semibold"><label htmlFor={operationId}>Sumă (£)</label>
          <span className="mt-1 flex gap-2">
            <input id={operationId} inputMode="decimal" placeholder="0,00" value={value} maxLength={14} onChange={event => setValue(event.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 p-2"/>
            <button type="button" disabled={!balances[from]} className="rounded-lg bg-indigo-50 px-3 text-indigo-700" onClick={() => setValue((balances[from]/100).toFixed(2))}>Transferă tot</button>
          </span>
        </div>
        {!balances[from] && <p role="status" className="text-amber-800">Firma sursă nu are credit disponibil. Inversează sensul transferului.</p>}
        {balances[from] > 0 && value && !valid && <p role="alert" className="text-rose-700">Introdu o sumă între £0.01 și {money(balances[from])}, cu maximum două zecimale.</p>}
        <table aria-live="polite" className="w-full text-right tabular-nums">
          <thead><tr><th className="text-left">Sold</th><th>Acum</th><th>După transfer</th></tr></thead>
          <tbody>{([from,to] as const).map(code => <tr key={code}>
            <td className="py-1 text-left">{code === 'vatra' ? 'Vatra' : 'Goodness'}</td><td>{money(balances[code])}</td>
            <td className="font-semibold">{valid ? money(balances[code]+(code===from ? -amount : amount)) : '—'}</td>
          </tr>)}</tbody>
        </table>
        <p className="text-slate-600">Facturile existente rămân neschimbate.</p>
        {error && <p role="alert" className="text-rose-700">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={() => dialog.current?.close()}>Renunță</button>
          <button type="button" disabled={!valid || busy} className="rounded-lg bg-indigo-700 px-4 py-2 font-semibold text-white disabled:opacity-50"
            onClick={submit}>{busy ? 'Se transferă…' : 'Confirmă transferul'}</button>
        </div>
      </fieldset>
    </dialog>
  </>;
}

type Transfer = {id:string; date:string; issuer:Issuer; amount:number};
export function ProtectedTransferHistory({ rows }: {rows: Array<{entries:Array<{
  sourceType:string; transferId?:string; id:string; originalAmount:number; issuerCode:Issuer; createdAt:string;
}>}>}) {
  const groups = new Map<string,Transfer>();
  for (const row of rows) for (const entry of row.entries || []) {
    if (entry.sourceType !== 'issuer_transfer') continue;
    const id = entry.transferId || entry.id;
    const amount = (groups.get(id)?.amount || 0) + Math.round(entry.originalAmount * 100);
    groups.set(id,{id, amount, issuer:entry.issuerCode, date:entry.createdAt});
  }
  return <TransferHistory rows={[...groups.values()].sort((a,b) => b.date.localeCompare(a.date))} />;
}

export function TransferHistory({ rows }: {rows:Transfer[]}) {
  if (!rows.length) return null;
  return <section className="rounded-xl border border-slate-200 bg-white p-4">
    <h3 className="mb-2 font-bold">Istoric transferuri</h3>
    <ul className="max-h-64 divide-y overflow-auto text-sm">{rows.map(row => <li key={row.id} className="flex flex-wrap justify-between gap-3 py-2">
      <time>{row.date.slice(0,10).split('-').reverse().join('.')}</time>
      <span>{row.issuer === 'vatra' ? 'Goodness → Vatra' : 'Vatra → Goodness'}</span>
      <strong>{money(row.amount)}</strong>
    </li>)}</ul>
  </section>;
}
