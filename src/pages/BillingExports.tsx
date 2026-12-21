import { useState, type FormEvent } from 'react';
import { api } from '../shared/api';
import type { SalesIssuer } from '../shared/salesDayBook';

export function BillingExports() {
  const [kind, setKind] = useState('sales');
  const isDebt = kind === 'debt';
  const [issuer, setIssuer] = useState<SalesIssuer | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!issuer || busy) return;
    setBusy(true);
    setMessage('');
    try {
      let buffer: Uint8Array;
      if (isDebt) {
        const report = await api.billing.getCustomerDebt(issuer, from, to);
        if (!report.invoices.length) {
          setMessage('Nu există facturi cu rest de plată pentru firma și perioada selectate.');
          return;
        }
        const { customerDebtWorkbook } = await import('../utils/customerDebtWorkbook');
        buffer = await customerDebtWorkbook(report);
      } else {
        const report = await api.billing.getSalesDayBook(issuer, from, to);
        if (!report.rows.length) {
          setMessage('Nu există documente pentru firma și perioada selectate.');
          return;
        }
        const { salesDayBookWorkbook } = await import('../utils/salesDayBookWorkbook');
        buffer = await salesDayBookWorkbook(report);
      }
      const result = await api.system.saveFile({
        buffer,
        defaultPath: `${isDebt ? 'Clienti_cu_debit' : 'Sales_Day_Book'}_${issuer}_${from}_${to}.xlsx`,
        filters: [{ name: 'Excel', extensions: ['xlsx'] }],
      });
      if (result.success) setMessage(`Fișier salvat în ${result.filePath}`);
      else if (!result.canceled) throw new Error(result.error || 'Salvarea a eșuat.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Exportul a eșuat.');
    } finally {
      setBusy(false);
    }
  }

  const field = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2';
  return <div className="p-8">
    <h1 className="text-3xl font-bold text-slate-900">Exporturi</h1>
    <form onSubmit={save} onChange={() => setMessage('')} className="mt-6 max-w-3xl rounded-xl border border-slate-200 bg-white p-6">
      <label className="block font-semibold">Tip de export
        <select className={field} disabled={busy} value={kind} onChange={e => setKind(e.target.value)}>
          <option value="sales">Export pentru contabilitate</option>
          <option value="debt">Clienți cu debit</option>
        </select>
      </label>
      <p className="mt-1 text-sm text-slate-600">{isDebt
        ? 'Facturi din registrul normal emise în perioada aleasă, cu suma rămasă de achitat astăzi.'
        : 'Facturi și Credit Notes din registrul normal, după data emiterii.'}</p>
      <fieldset disabled={busy} className="mt-5 grid gap-4 sm:grid-cols-2">
        <label className="sm:col-span-2">Firma emitentă<select required className={field} value={issuer} onChange={e => setIssuer(e.target.value as SalesIssuer)}>
          <option value="">Selectează firma</option><option value="goodness">The Goodness Baker Ltd</option><option value="vatra">Vatra Românească Ltd</option>
        </select></label>
        <label>De la<input className={field} type="date" required value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} /></label>
        <label>Până la<input className={field} type="date" required value={to} min={from || undefined} onChange={e => setTo(e.target.value)} /></label>
        <button className="w-fit rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-60" disabled={busy}>
          {busy ? 'Se pregătește exportul…' : 'Exportă în Excel'}
        </button>
      </fieldset>
      {message && <p role="status" className="mt-4 break-words text-sm">{message}</p>}
    </form>
  </div>;
}
