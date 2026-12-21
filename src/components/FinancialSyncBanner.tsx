import { useEffect,useState } from 'react';
import { api } from '../shared/api';
import type { SyncOverview } from '../shared/syncOverview';

export function FinancialSyncBanner({ status: state, refresh }: {
  status: SyncOverview['financial'] | undefined;
  refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [retryError, setRetryError] = useState(false);
  const [lastWriter, setLastWriter] = useState(false);
  useEffect(() => {
    if (state) setLastWriter(state.writer);
    setRetryError(false);
  }, [state]);
  const error = state === null || retryError;
  const pending = state?.pending;
  const blocked = state?.blocked ?? [];
  const temporary = state?.temporary;
  const message=error?'Starea sincronizării financiare nu este disponibilă':!state?'Se verifică sincronizarea financiară…':!state.writer?'Sincronizarea financiară este gestionată de calculatorul principal (Writer).':blocked.length?`Sincronizarea necesită corectarea asocierii sau configurației: ${blocked.join(', ')}. Deschide Setări Facturare.`:state.publishing?'Sincronizarea financiară este în curs…':temporary?'Conexiunea nu a confirmat modificările financiare. Reîncercare automată.':pending?'Modificările financiare așteaptă sincronizarea — platforma clienților folosește încă ultimul sold confirmat.':'Modificările financiare sunt sincronizate cu platforma clienților.';
  return <aside role="status" className={`px-4 py-2 text-sm ${error||pending?'bg-amber-50 text-amber-900':'bg-emerald-50 text-emerald-900'}`}>
    {message}
    {(state?.writer ?? lastWriter)&&(error||!!pending)&&<button className="ml-3 underline disabled:opacity-50" disabled={busy} onClick={async()=>{setBusy(true);try{await api.billing.publishNow();await refresh();}catch{setRetryError(true);}finally{setBusy(false);}}}>{busy?'Se reîncearcă…':'Reîncearcă sincronizarea'}</button>}
  </aside>;
}
