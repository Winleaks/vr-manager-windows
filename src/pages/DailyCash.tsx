import { useCashRole } from '../hooks/useCashRole';
import { isStaleDriverReceipt, reviewDriverReceipt } from '../shared/driverCashRevision';
import { DriverCollectionsReport } from '../components/DriverCollectionsReport';
import { confirmAction, notify } from '../utils/feedback';
import { useEffect, useState } from 'react';
import { 
  Wallet, 
  TrendingUp, 
  TrendingDown, 
  Truck,
  User,
  Trash2,
  LockKeyhole,
  MessageCircle,
  RotateCcw
} from 'lucide-react';
import { useCashStore } from '../store/cashStore';
import { DateRangePicker } from '../components/DateRangePicker';
import { api } from '../shared/api';

export function DailyCash() {
  const { activeDay, dateFilter, setDateFilter, revision, refreshDay, reportDrivers } = useCashStore();
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const deviceRole = useCashRole();
  const [initializingBalance, setInitializingBalance] = useState(false);
  const [selectedReport, setSelectedReport] = useState<any | null>(null);
  const [reportAction, setReportAction] = useState<'close' | 'reopen' | 'whatsapp' | null>(null);


  useEffect(() => {
    let current = true;
    const { startDate, endDate } = dateFilter;
    setLoading(true);
    setFailed(false);
    setSelectedReport(null);
    Promise.all([
      api.dailyCash.getTransactionsByDateRange(startDate, endDate),
      startDate === endDate ? api.dailyCash.getDailyReport(startDate, 'summary') : null,
    ]).then(([rows, report]) => {
      if (current) { setData(rows); setSelectedReport(report); }
    }).catch(() => {
      if (current) { setData([]); setFailed(true); }
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [dateFilter, revision, retry]);

  const handleInitializeBalance = async () => {
    if (!activeDay) return;
    if (!(await confirmAction('Confirmi că numerarul fizic existent acum este £578.25? Această inițializare se poate face o singură dată.'))) return;
    setInitializingBalance(true);
    try {
      await api.dailyCash.initializeBalance(activeDay.id, 578.25);
      await refreshDay();
    } catch (error: any) {
      notify(error?.message || 'Soldul inițial nu a putut fi configurat.');
    } finally {
      setInitializingBalance(false);
    }
  };

  const handleDeleteTransaction = async (id: number, expectedRevision: number | undefined) => {
    if ((await confirmAction('Ești sigur că vrei să ștergi această tranzacție din registru?'))) {
      try {
        await api.dailyCash.deleteTransaction(id, expectedRevision);
        await refreshDay();
      } catch (error: any) {
        if (isStaleDriverReceipt(error)) {
          await refreshDay();
          notify(reviewDriverReceipt);
          return;
        }
        notify(error?.message || 'Tranzacția nu a putut fi ștearsă.');
      }
    }
  };

  const handleCloseDay = async () => {
    if (!selectedReport || selectedReport.isClosed) return;
    if (!(await confirmAction(`Închizi ziua ${selectedReport.date} cu soldul calculat de £${Number(selectedReport.balance).toFixed(2)}? Tranzacțiile vor fi blocate.`))) return;
    setReportAction('close');
    try {
      await api.dailyCash.closeDay(selectedReport.dayId);
      await refreshDay();
    } catch (error: any) {
      notify(error?.message || 'Ziua de casă nu a putut fi închisă.');
    } finally {
      setReportAction(null);
    }
  };

  const handleReopenDay = async () => {
    if (!selectedReport?.canReopen) return;
    if (!(await confirmAction('Redeschizi ziua curentă? Orice raport pregătit anterior trebuie regenerat și retrimis.'))) return;
    setReportAction('reopen');
    try {
      await api.dailyCash.reopenDay(selectedReport.dayId);
      await refreshDay();
    } catch (error: any) {
      notify(error?.message || 'Ziua de casă nu a putut fi redeschisă.');
    } finally {
      setReportAction(null);
    }
  };

  const handleWhatsAppReport = async () => {
    if (!selectedReport) return;
    setReportAction('whatsapp');
    try {
      const result = await api.dailyCash.prepareWhatsAppReport(selectedReport.date);
      const instructions = result.deliveryMethod === 'windows-share'
        ? 'Alege WhatsApp din fereastra Windows, apoi selectează destinatarul și apasă Trimite. PDF-ul este deja inclus.'
        : 'WhatsApp a fost deschis, iar PDF-ul este selectat în Explorer. Atașează-l, alege destinatarul și apasă Trimite.';
      notify(`PDF-ul a fost pregătit la:\n${result.filePath}\n\n${instructions}`);
    } catch (error: any) {
      notify(error?.message || 'Raportul WhatsApp nu a putut fi pregătit.');
    } finally {
      setReportAction(null);
    }
  };

  // Aggregations based on fetched data
  const totalIn = data.filter(t => t.type === 'IN').reduce((sum, t) => sum + t.amount, 0);
  const totalOut = data.filter(t => t.type === 'OUT').reduce((sum, t) => sum + t.amount, 0);
  const netCashFlow = totalIn - totalOut;

  return (
    <div className="p-8 pb-32">
      <div className="max-w-6xl mx-auto space-y-6">
        
        {/* Header */}
        <div className="flex flex-col gap-5 bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-sm">
              <Wallet size={26} />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-800">Daily Cash Dashboard</h1>
              <p className="text-slate-500 text-sm">Privire de ansamblu asupra fluxului de numerar</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <DateRangePicker 
              startDate={dateFilter.startDate} 
              endDate={dateFilter.endDate} 
              onChange={setDateFilter} 
            />
            {deviceRole === 'writer' && selectedReport && (
              <>
                {!selectedReport.isClosed && activeDay?.id === selectedReport.dayId && (
                  <button
                    type="button"
                    onClick={handleCloseDay}
                    disabled={reportAction !== null}
                    className="px-4 py-2.5 rounded-xl bg-slate-800 text-white font-medium flex items-center gap-2 disabled:opacity-50"
                  >
                    <LockKeyhole size={18} />
                    {reportAction === 'close' ? 'Se închide...' : 'Închide ziua'}
                  </button>
                )}
                {selectedReport.canReopen && (
                  <button
                    type="button"
                    onClick={handleReopenDay}
                    disabled={reportAction !== null}
                    className="px-4 py-2.5 rounded-xl bg-amber-100 text-amber-800 font-medium flex items-center gap-2 disabled:opacity-50"
                  >
                    <RotateCcw size={18} />
                    {reportAction === 'reopen' ? 'Se redeschide...' : 'Redeschide ziua'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleWhatsAppReport}
                  disabled={reportAction !== null}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 text-white font-medium flex items-center gap-2 disabled:opacity-50"
                >
                  <MessageCircle size={18} />
                  {reportAction === 'whatsapp' ? 'Se pregătește...' : 'Trimite pe WhatsApp'}
                </button>
              </>
            )}
            {deviceRole === 'writer' && dateFilter.startDate !== dateFilter.endDate && (
              <span className="text-xs text-slate-500">Selectează o singură zi pentru raport.</span>
            )}
          </div>
        </div>

        <DriverCollectionsReport catalog={reportDrivers} startDate={dateFilter.startDate} endDate={dateFilter.endDate} refreshKey={revision} />

        {/* Dashboard Cards */}
        {!failed && !loading && <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-between">
            <div className="text-slate-500 text-sm font-medium mb-2">Tranzacții (Perioadă)</div>
            <div className="text-2xl font-bold text-slate-800">{data.length}</div>
          </div>
          
          <div className="bg-emerald-50 p-5 rounded-2xl border border-emerald-100 shadow-sm flex flex-col justify-between">
            <div className="text-emerald-700 text-sm font-medium mb-2 flex items-center gap-1"><TrendingUp size={16}/> Total Intrări</div>
            <div className="text-2xl font-bold text-emerald-700">
              {totalIn.toFixed(2)} <span className="text-sm font-normal opacity-80">£</span>
            </div>
          </div>

          <div className="bg-rose-50 p-5 rounded-2xl border border-rose-100 shadow-sm flex flex-col justify-between">
            <div className="text-rose-700 text-sm font-medium mb-2 flex items-center gap-1"><TrendingDown size={16}/> Total Ieșiri</div>
            <div className="text-2xl font-bold text-rose-700">
              {totalOut.toFixed(2)} <span className="text-sm font-normal opacity-80">£</span>
            </div>
          </div>

          <div className="bg-slate-800 p-5 rounded-2xl border border-slate-700 shadow-lg flex flex-col justify-between relative overflow-hidden">
            <div className="text-slate-300 text-sm font-medium mb-2 relative z-10">Cash Flow Net</div>
            <div className={`text-3xl font-bold relative z-10 ${netCashFlow >= 0 ? 'text-white' : 'text-rose-400'}`}>
              {netCashFlow > 0 ? '+' : ''}{netCashFlow.toFixed(2)} <span className="text-lg font-normal text-slate-400">£</span>
            </div>
            <Wallet className="absolute -right-4 -bottom-4 w-24 h-24 text-slate-700 opacity-50" />
          </div>
        </div>}
        
        {/* Current Active Day Status (Always visible regardless of filter, just as an indicator) */}
        {activeDay && (
          <div className="bg-blue-50 border border-blue-200 p-4 rounded-xl flex flex-wrap gap-4 justify-between items-center text-blue-800">
            <div>
              <span className="font-bold">Sesiune curentă deschisă:</span> {activeDay.date}
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <div>Sold Deschidere: <span className="font-bold">£{activeDay.opening_balance.toFixed(2)}</span></div>
              <div>Sold Curent: <span className="font-bold">£{activeDay.current_balance.toFixed(2)}</span></div>
              {deviceRole === 'writer' && !activeDay.balance_initialized && (
                <button
                  type="button"
                  onClick={handleInitializeBalance}
                  disabled={initializingBalance}
                  className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-sm font-medium hover:bg-emerald-800"
                >
                  {initializingBalance ? 'Se configurează...' : 'Confirmă sold inițial £578.25'}
                </button>
              )}
              {activeDay.balance_initialized && (
                <span className="px-3 py-1.5 rounded-lg bg-emerald-100 text-emerald-800 text-sm font-medium">
                  Sold administrat automat
                </span>
              )}
            </div>
          </div>
        )}

        {!activeDay && selectedReport?.isClosed && (
          <div className="bg-slate-100 border border-slate-200 p-4 rounded-xl flex flex-wrap gap-4 justify-between items-center text-slate-700">
            <div><span className="font-bold">Zi închisă:</span> {selectedReport.date}</div>
            <div>Sold Final: <span className="font-bold">£{Number(selectedReport.balance).toFixed(2)}</span></div>
          </div>
        )}

        {/* Transactions Table */}
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="p-5 border-b border-slate-100 bg-slate-50 flex justify-between items-center">
            <h2 className="font-bold text-slate-800">Istoric Tranzacții (Perioada Selectată)</h2>
          </div>
          {failed ? (
             <div role="alert" className="p-8 text-center text-red-700">
               Istoricul casei nu a putut fi actualizat. <button className="underline" onClick={() => setRetry(value => value + 1)}>Reîncearcă</button>
             </div>
          ) : loading ? (
             <div className="p-8 text-center text-slate-500">Se încarcă...</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-6 py-4 font-medium">Dată/Ora</th>
                    <th className="px-6 py-4 font-medium">Tip</th>
                    <th className="px-6 py-4 font-medium">Categorie / Detalii</th>
                    <th className="px-6 py-4 font-medium text-right">Suma</th>
                    <th className="px-6 py-4 font-medium">Note</th>
                    <th className="px-6 py-4 font-medium text-right">Acțiuni</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-6 py-8 text-center text-slate-500">Nicio tranzacție înregistrată.</td>
                    </tr>
                  ) : (
                    data.map(t => (
                      <tr key={t.id} className="hover:bg-slate-50 transition-colors">
                        <td className="px-6 py-4 text-slate-500">
                          {(t.driver_cash_root && t.transaction_date
                            ? new Date(`${t.transaction_date}T00:00:00`)
                            : new Date(t.created_at)).toLocaleDateString('ro-RO')} <br/>
                          <span className="text-xs" title={t.driver_cash_root ? new Date(t.created_at).toLocaleString('ro-RO') : undefined}>
                            {t.driver_cash_root && 'Import '}{new Date(t.created_at).toLocaleTimeString('ro-RO', {hour:'2-digit', minute:'2-digit'})}
                          </span>
                        </td>
                        <td className="px-6 py-4">
                          {t.type === 'IN' 
                            ? <span className="bg-emerald-100 text-emerald-700 px-2 py-1 rounded text-xs font-bold">IN</span>
                            : <span className="bg-rose-100 text-rose-700 px-2 py-1 rounded text-xs font-bold">OUT</span>
                          }
                        </td>
                        <td className="px-6 py-4">
                          <div className="font-medium text-slate-800">
                            {t.category === 'driver_collection' ? (t.driver_cash_correction || 'Încasare Șofer') : t.category === 'other_collection' ? 'Încasare altă sursă' :
                             t.category === 'direct_sale' ? 'Vânzare Directă' : 
                             t.category === 'purchase' ? 'Achiziție Marfă' : 
                             t.category === 'cash_adjustment' ? 'Ajustare Sold' :
                             t.category === 'cash_collection' ? 'Colectare Cash' : 'Alte Cheltuieli'}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 flex gap-2">
                            {t.driver_name && <span className="flex items-center gap-1"><Truck size={12}/> {t.driver_name}</span>}
                            {t.employee_name && <span className="flex items-center gap-1"><User size={12}/> {t.employee_name}</span>}
                            {t.reference_name && <span className="flex items-center gap-1"><User size={12}/> {t.reference_name}</span>}
                          </div>
                        </td>
                        <td className={`px-6 py-4 font-bold text-right ${t.type === 'IN' ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {t.type === 'IN' ? '+' : '-'}{t.amount.toFixed(2)} £
                        </td>
                        <td className="px-6 py-4 text-slate-600">{t.driver_cash_root ? [t.driver_cash_store_name, t.driver_cash_company_name].filter(Boolean).join(" · ") || t.notes : t.notes}{t.driver_cash_conflict && <strong className="block text-amber-800">{t.driver_cash_conflict}</strong>}</td>
                        <td className="px-6 py-4 text-right">
                          {deviceRole === 'writer' && Number(t.cash_day_closed) === 0 && t.category !== 'cash_adjustment' ? (
                            <button
                              onClick={() => handleDeleteTransaction(t.id, t.driver_cash_revision)}
                              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                              title="Șterge tranzacția"
                            >
                              <Trash2 size={16} />
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">{Number(t.cash_day_closed) === 1 ? 'Zi închisă' : ''}</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
