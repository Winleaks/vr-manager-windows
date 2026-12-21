import { useEffect, useRef, useState } from 'react';
import { api } from '../shared/api';
import type { SyncOverview } from '../shared/syncOverview';
import { DocumentSyncBanner } from './DocumentSyncBanner';
import { FinancialSyncBanner } from './FinancialSyncBanner';

export function SyncBanners() {
  const [overview, setOverview] = useState<SyncOverview>();
  const refreshNow = useRef<() => Promise<void>>(async () => {});
  const documentRevision = useRef(0);
  useEffect(() => {
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      clearTimeout(timer);
      const request = ++generation;
      const before = documentRevision.current;
      let next: SyncOverview;
      try { next = await api.billing.getSyncOverview(); }
      catch { next = { financial: null, documents: null }; }
      if (request !== generation) return;
      // A manual retry may have returned a newer document status during this read.
      if (before === documentRevision.current || !next.documents?.canRetry ||
          next.documents.verificationPending || next.financial?.writer === false) setOverview(next);
      else setOverview(current => ({ ...next, documents: current?.documents ?? null }));
      timer = setTimeout(refresh, 5000);
    }
    refreshNow.current = refresh;
    const unsubscribe = api.billing.onVisibilityReady(refresh);
    void refresh();
    return () => { generation++; unsubscribe(); refreshNow.current = async () => {}; clearTimeout(timer); };
  }, []);

  return <>
    <DocumentSyncBanner status={overview?.documents} onRetried={documents => {
      documentRevision.current++;
      setOverview(current => {
        // A delayed Writer retry cannot supersede a role change or an unverified register.
        if (!current?.documents?.canRetry || current.financial?.writer === false ||
            (current.documents.verificationPending && !documents.verificationPending)) return current;
        return { financial: current.financial, documents };
      });
    }} />
    <FinancialSyncBanner status={overview?.financial}
      canRetry={overview?.financial?.writer ?? (overview?.documents?.canRetry === true && !overview.documents.verificationPending)}
      refresh={() => refreshNow.current()} />
  </>;
}
