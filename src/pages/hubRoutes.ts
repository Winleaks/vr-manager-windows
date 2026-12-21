import { lazy } from 'react';

// Share only module code. Each mounted page still reads its own current data.
function moduleLoader<T>(load: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return () => pending ??= load().catch(error => {
    pending = undefined;
    throw error;
  });
}
const billing = moduleLoader(() => import('./BillingLayout'));
const cash = moduleLoader(() => import('./DailyCashLayout'));
export const BillingLayout = lazy(async () => ({ default: (await billing()).BillingLayout }));
export const DailyCashLayout = lazy(async () => ({ default: (await cash()).DailyCashLayout }));

export function prepareRoute(id: string) {
  const load = id === 'facturare' ? billing : id === 'cash' ? cash : null;
  // A speculative failure must not replace the Hub or poison React.lazy.
  if (load) void load().catch(() => {});
}

export function prepareHubRoutes() {
  if (!window.requestIdleCallback) return;
  let handle = window.requestIdleCallback(() => {
    prepareRoute('facturare');
    handle = window.requestIdleCallback(() => prepareRoute('cash'));
  });
  return () => window.cancelIdleCallback(handle);
}
