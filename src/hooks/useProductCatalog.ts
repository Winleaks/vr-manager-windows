import { useEffect, useState } from 'react';
import { api } from '../shared/api';

type Catalog = { products: any[]; employees: any[] };
type Purpose = 'production' | 'sale';

// Read fresh options for each form. A late response from a closed form must
// never populate a different sale, day or production entry.
export function useProductCatalog(purpose: Purpose, open: boolean, day?: number) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setCatalog(null);
    setFailed(false);
    if (!open) return;
    let current = true;
    const sale = purpose === 'sale';
    Promise.all([api.finishedProducts.getAll(), sale ? api.employees.getAll() : []])
      .then(([products, employees]) => {
        if (!current) return;
        setCatalog({
          products: sale ? products.filter((p: any) => p.is_active) : products,
          employees: employees.filter((e: any) => e.is_active),
        });
      }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [purpose, open, day, attempt]);
  return { catalog, failed, retry: () => setAttempt(n => n + 1) };
}
