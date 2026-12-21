import { create } from 'zustand';
import { notify } from '../utils/feedback';
import { api } from '../shared/api';

interface CashStore {
  activeDay: any;
  revision: number;
  drivers: any[];
  reportDrivers?: {id:number; name:string}[];
  employees: any[];
  products: any[];
  isModalOpen: 'incasare' | 'vanzare' | 'plata' | 'colectare' | 'z' | null;
  dateFilter: { startDate: string; endDate: string };
  openModal: (type: 'incasare' | 'vanzare' | 'plata' | 'colectare' | 'z') => void;
  closeModal: () => void;
  setDateFilter: (startDate: string, endDate: string) => void;
  loadData: () => Promise<void>;
  refreshDay: (stockChanged?: boolean) => Promise<void>;
}

// Day-only refreshes must not cancel pending catalog reads.
let latestDay = 0;
let latestCatalog = 0;
let latestProducts = 0;
const activeRows = (rows: any[]) => rows.filter(row => row.is_active);

export const useCashStore = create<CashStore>((set) => ({
  activeDay: null,
  revision: 0,
  drivers: [],
  employees: [],
  products: [],
  isModalOpen: null,
  dateFilter: { 
    startDate: new Date().toISOString().split('T')[0], 
    endDate: new Date().toISOString().split('T')[0] 
  },
  openModal: (type) => set({ isModalOpen: type }),
  closeModal: () => set({ isModalOpen: null }),
  setDateFilter: (startDate, endDate) => set(state =>
    state.dateFilter.startDate === startDate && state.dateFilter.endDate === endDate
      ? state : { dateFilter: { startDate, endDate } }),
  refreshDay: async (stockChanged = false) => {
    const dayRequest = ++latestDay;
    const productRequest = stockChanged ? ++latestProducts : null;
    // The write already committed. A failed read must not invite a second payment.
    const [day, products] = await Promise.allSettled([
      api.dailyCash.getActiveDay(),
      stockChanged ? api.finishedProducts.getAll() : null,
    ]);
    const applyDay = dayRequest === latestDay;
    const applyProducts = productRequest === latestProducts;
    if (!applyDay && !applyProducts) return;
    if ((applyDay && day.status === 'rejected') || (applyProducts && products.status === 'rejected')) {
      notify('Operațiunea a fost salvată. Redeschide Casa pentru a verifica soldul și stocul.');
    }
    set(state => ({
      ...(applyDay && { activeDay: day.status === 'fulfilled' ? day.value : null, revision: state.revision + 1, reportDrivers: undefined }),
      ...(applyProducts && { products: products.status === 'fulfilled' ? activeRows(products.value) : [] }),
    }));
  },
  loadData: async () => {
    const dayRequest = ++latestDay;
    // The module may have been prepared on the Hub before midnight.
    const today = new Date().toISOString().slice(0, 10);
    const catalogRequest = ++latestCatalog;
    const productRequest = ++latestProducts;
    const [day, drivers, employees, products] = await Promise.all([
      api.dailyCash.getActiveDay(), api.drivers.getAll(),
      api.employees.getAll(), api.finishedProducts.getAll(),
    ]);
    if (catalogRequest !== latestCatalog) return;
    set(state => ({
      ...(dayRequest === latestDay && { activeDay: day, revision: state.revision + 1 }),
      ...(productRequest === latestProducts && { products: activeRows(products) }),
      ...(state.revision === 0 && { dateFilter: { startDate: today, endDate: today } }),
      drivers: activeRows(drivers),
      reportDrivers: drivers,
      employees: activeRows(employees),
    }));
  }
}));
