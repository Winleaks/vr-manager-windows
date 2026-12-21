import { format } from 'date-fns';
import { create } from 'zustand';
import { notify } from '../utils/feedback';
import { api } from '../shared/api';

interface CashStore {
  activeDay: any;
  revision: number;
  drivers: any[];
  reportDrivers?: {id:number; name:string}[];
  isModalOpen: 'incasare' | 'vanzare' | 'plata' | 'colectare' | 'z' | null;
  followToday: boolean;
  dateFilter: { startDate: string; endDate: string };
  openModal: (type: 'incasare' | 'vanzare' | 'plata' | 'colectare' | 'z') => void;
  closeModal: () => void;
  setDateFilter: (startDate: string, endDate: string) => void;
  loadData: () => Promise<void>;
  refreshDay: () => Promise<void>;
}

// Day-only refreshes must not cancel pending catalog reads.
let latestDay = 0;
let latestCatalog = 0;
const activeRows = (rows: any[]) => rows.filter(row => row.is_active);

// Match the local calendar used by rolloverCashDay, even after an idle preload.
const localToday = () => format(new Date(), 'yyyy-MM-dd');
function todayRange() {
  const today = localToday();
  return { startDate: today, endDate: today };
}
function refreshedDay(state: CashStore, activeDay: CashStore['activeDay']) {
  return {
    activeDay,
    revision: state.revision + 1,
    dateFilter: state.followToday ? todayRange() : state.dateFilter,
  };
}

export const useCashStore = create<CashStore>((set) => ({
  activeDay: null,
  revision: 0,
  drivers: [],
  isModalOpen: null,
  followToday: true,
  dateFilter: todayRange(),
  openModal: (type) => set({ isModalOpen: type }),
  closeModal: () => set({ isModalOpen: null }),
  setDateFilter: (startDate, endDate) => set(state =>
    state.dateFilter.startDate === startDate && state.dateFilter.endDate === endDate
      ? state : { dateFilter: { startDate, endDate }, followToday: startDate === endDate && startDate === localToday() }),
  refreshDay: async () => {
    const request = ++latestDay;
    // The write already committed. A failed read must not invite a second payment.
    let activeDay = null;
    try { activeDay = await api.dailyCash.getActiveDay(); }
    catch {
      if (request === latestDay) notify('Operațiunea a fost salvată. Redeschide Casa pentru a verifica soldul și stocul.');
    }
    if (request === latestDay) set(state => ({ ...refreshedDay(state, activeDay), reportDrivers: undefined }));
  },
  loadData: async () => {
    const dayRequest = ++latestDay;
    const catalogRequest = ++latestCatalog;
    const [day, drivers] = await Promise.all([api.dailyCash.getActiveDay(), api.drivers.getAll()]);
    if (catalogRequest !== latestCatalog) return;
    set(state => ({
      ...(dayRequest === latestDay && refreshedDay(state, day)),
      drivers: activeRows(drivers),
      reportDrivers: drivers,
    }));
  }
}));
