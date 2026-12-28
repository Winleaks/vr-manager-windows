export const kinds = { cash: 'Încasare', purchase: 'Cumpărături', task: 'Sarcină', announcement: 'Anunț' };
export const schedules = {
  now: 'Acum', shift: 'La începutul turei', date: 'La o dată',
  next_delivery: 'Următoarea livrare', weekly: 'Săptămânal', every_delivery: 'La fiecare livrare',
};
export const statuses = {
  queued: 'Programată', open: 'În lucru', done: 'Finalizată', review: 'De verificat',
  cancelled: 'Anulată', closed: 'Închisă',
};
export const weekdays = ['Luni', 'Marți', 'Miercuri', 'Joi', 'Vineri', 'Sâmbătă', 'Duminică'];
export type Kind = keyof typeof kinds;
export type Schedule = keyof typeof schedules;
export type Driver = {id: string; name: string; notifications_active?: boolean};
export type Store = {
  id: string; name: string; address: string | null; postcode: string | null;
  company: string | null; route: string | null; driver_id: string | null; outstanding_pence: number | null;
};
type Content = {title: string; note: string | null; amount_pence: number | null};
export type Task = Content & {
  id: string; kind: Kind; schedule: Schedule; created_at: string; version: number;
  store_id: string | null; store_name: string | null; driver_id: string | null; day: string | null;
  address: string | null; postcode: string | null; paid_pence: number | null; reason: string | null;
  received_at: string | null; opened_at: string | null; completed_at: string | null;
  cash_state: string | null; status: keyof typeof statuses; revision: number | null;
  responsible_id?: string | null;
  payments?: {driver_id: string; amount_pence: number; confirmed_at_ms: number; debt: boolean}[];
  independent_pence?: number | null; root_id: string | null; latest_id: string | null; confirmed_ms: number | null;
};
export type Rule = Content & {
  id: string; schedule: 'weekly' | 'every_delivery'; weekdays: number[] | null;
  enabled: boolean; blocked: boolean; store_id: string;
};
export type TaskEvent = {task_id: string; paid_pence?: number | null; event: string; at: string; driver_id: string | null; reason: string | null};
export type TaskSnapshot = {drivers: Driver[]; stores: Store[]; tasks: Task[]; rules: Rule[]; history: TaskEvent[]};
type Create = {
  action: 'create'; kind: Kind; schedule: Schedule; title: string; note: string;
  day?: string; weekdays?: number[]; drivers?: string[];
  stores?: {store_id: string; amount_pence: number | null; note: string}[];
};
export type Change = Create | ({action: 'edit' | 'rule_edit'; version?: number; id: string; weekdays?: number[]} & Content)
  | {action: 'toggle'; id: string; enabled: boolean}
  | {action: 'cancel' | 'close'; version: number; id: string}
  | {action: 'reschedule'; version: number; id: string; day: string; amount_pence: number | null};
export type TaskCommand = {action: 'snapshot'; day?: string} | (Change & {operation_id: string});

const london = {timeZone: 'Europe/London'};
export const today = (date = new Date()) => date.toLocaleDateString('en-CA', london);
export const londonTime = (at: string | number) => new Date(at).toLocaleTimeString('ro-RO', {
  ...london, hour: '2-digit', minute: '2-digit',
});
export const stamp = (at: string | number) => new Date(at).toLocaleString('ro-RO', {
  ...london, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
export const pounds = (pence: number) => (pence / 100).toLocaleString('en-GB', {style: 'currency', currency: 'GBP'});
export const address = (s: Pick<Store, 'address' | 'postcode'>) => [s.address, s.postcode].filter(Boolean).join(' · ');

export function amountPence(input: string) {
  const value = input.trim();
  if (!value) return null;
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value);
  const pence = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : 0;
  if (pence < 1 || pence > 100_000_000_000) throw new Error('Introdu o sumă pozitivă în £, cu cel mult două zecimale, sau lasă câmpul gol.');
  return pence;
}

function normalize(value: string) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}|\s/gu, '');
}
export function matches(query: string, ...values: (string | null | undefined)[]) {
  const text = normalize(values.join('|'));
  return query.trim().split(/\s+/).every(term => text.includes(normalize(term)));
}

export function isConflict(task: Task) {
  return task.cash_state?.toUpperCase() === 'CONFLICT';
}
export function responsible(task: Task) {
  return task.responsible_id === undefined ? task.driver_id : task.responsible_id;
}
export function unallocated(task: Task) {
  return task.kind === 'cash' && task.status !== 'done' && task.status !== 'closed' &&
    task.status !== 'cancelled' && !!task.payments?.some(payment => !payment.debt);
}
export function needsReview(task: Task) {
  return task.status === 'review' || isConflict(task) || unallocated(task);
}
export function isActive(task: Task) {
  return task.status === 'queued' || task.status === 'open';
}

export function isAcknowledged(task: Task) {
  return task.kind === 'announcement' && task.status === 'done';
}
export function taskStatus(task: Task) {
  if (task.kind === 'cash') {
    if (needsReview(task)) return 'De verificat';
    if (task.status === 'done' && task.paid_pence) return 'Încasat';
    if (isActive(task) && task.paid_pence && task.amount_pence && task.paid_pence < task.amount_pence) return 'Încasat parțial';
  }
  return isAcknowledged(task) ? 'Am înțeles' : statuses[task.status];
}

// Keep the operation ID through retries, including a lost response after commit.
export function prepareCommand(change: Change, previous?: TaskCommand) {
  const command = {...change, operation_id: previous && previous.action !== 'snapshot' ? previous.operation_id : crypto.randomUUID()};
  if (previous && JSON.stringify(previous) !== JSON.stringify(command)) command.operation_id = crypto.randomUUID();
  return command;
}
