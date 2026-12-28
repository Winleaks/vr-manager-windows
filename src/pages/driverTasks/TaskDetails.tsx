import { Link } from 'react-router-dom';
import { ArrowUpRight, CalendarClock, Check, Pencil, X } from 'lucide-react';
import {
  address, isAcknowledged, isActive, isConflict, kinds, pounds, responsible, schedules, stamp, statuses, taskStatus,
  type Task, type TaskEvent,
} from '../../shared/driverTasks';
import type { Editor } from './TaskDialog';

const audit: Record<string, string> = {
  ...statuses, created: 'Cerere creată', assigned: 'Alocare schimbată', edited: 'Cerere modificată',
  opened: 'Deschisă', received: 'Primită pe telefon', cash: 'Încasare actualizată', updated: 'Actualizată',
};
const paymentState: Record<string, string> = {
  CONFLICT: 'Conflict în Daily Cash', PROCESSED: 'Înregistrată în Daily Cash', PENDING: 'În curs de sincronizare',
};
export function PaymentStatus({task}: {task: Task}) {
  return task.cash_state && <small className={isConflict(task) ? 'dt-red' : ''}>{paymentState[task.cash_state] ?? task.cash_state}</small>;
}

function remainingPence(task: Task) {
  if (task.kind !== 'cash' || task.amount_pence == null || ['closed', 'cancelled'].includes(task.status)) return null;
  return Math.max(0, task.amount_pence - (task.paid_pence ?? 0));
}

export function PartialBalance({task}: {task: Task}) {
  const remaining = remainingPence(task);
  if (!remaining || !task.paid_pence) return null;
  return <small><b className="text-amber-800">Rămas de încasat · {pounds(remaining)}</b></small>;
}

export function TaskDetails({task, names, history, edit}: {
  task: Task; names: Map<string, string>; history: TaskEvent[]; edit: (editor: Editor) => void;
}) {
  const remaining = remainingPence(task);
  const timeline = history.filter(event => event.task_id === task.id);
  return <aside className="dt-panel p-5 space-y-4" aria-label="Detalii cerere">
    <header>
      <small>{kinds[task.kind]} · {taskStatus(task)}</small>
      <h2 className="text-xl">{task.title}</h2>
      <p>{names.get(responsible(task) ?? '') ?? 'Fără șofer alocat'} · {task.schedule === 'date' ? '' : schedules[task.schedule]} {task.day?.split('-').reverse().join('.')}</p>
    </header>
    {responsible(task) !== task.driver_id && <small>Notificare trimisă către {names.get(task.driver_id ?? '') ?? '—'}</small>}
    {task.store_name && <div><b>{task.store_name}</b><small>{address(task)}</small></div>}
    {task.note && <p className="whitespace-pre-wrap bg-slate-50 p-3 rounded-lg">{task.note}</p>}
    {task.reason && <div className="bg-amber-50 text-amber-950 p-3 rounded-lg">
      <b>Motiv</b><p className="whitespace-pre-wrap">{task.reason}</p>
    </div>}
    {task.kind === 'cash' && <div className="space-y-2">
      <dl className="dt-facts">
        <dt>Solicitat</dt><dd>{task.amount_pence == null ? 'Fără sumă fixă' : pounds(task.amount_pence)}</dd>
        <dt>Încasat</dt><dd>{pounds(task.paid_pence ?? 0)}</dd>
        {remaining != null && <>
          <dt><b>Rămas de încasat</b></dt><dd><b>{pounds(remaining)}</b></dd>
        </>}
        {!task.payments && task.independent_pence != null && <>
          <dt>Separat de livrare</dt><dd>{pounds(task.independent_pence)}</dd>
        </>}
        {!task.payments && task.confirmed_ms && <>
          <dt>Ultima confirmare</dt><dd>{stamp(task.confirmed_ms)}</dd>
          <dt>Versiunea încasării</dt><dd>{task.revision}</dd>
        </>}
      </dl>
      {task.payments?.map((payment, i) => <div key={i}
        className={payment.debt ? 'text-emerald-800' : 'text-amber-800'}>
        <b>{payment.debt ? 'Încasat pentru datorie' : 'Sumă nealocată datoriei'} · {pounds(payment.amount_pence)}</b>
        <small>{names.get(payment.driver_id) ?? 'Șofer necunoscut'} · {stamp(payment.confirmed_at_ms)}</small>
        {!payment.debt && <small>Verifică destinația banilor înainte de a solicita din nou plata.</small>}
      </div>)}
      <PaymentStatus task={task}/>
      {task.cash_state && <Link to="/daily-cash/dashboard" className="inline-flex gap-1 items-center text-cyan-800 font-semibold">
        {isConflict(task) ? 'Verifică declarația în Daily Cash' : 'Deschide Daily Cash'} <ArrowUpRight size={16}/>
      </Link>}
    </div>}
    <dl className="dt-facts">
      {([['Creată', task.created_at], ['Primită', task.received_at], ['Deschisă', task.opened_at], [isAcknowledged(task) ? 'Am înțeles' : 'Rezolvată', task.completed_at]] as const)
        .map(([key, at]) => <div className="contents" key={key}><dt>{key}</dt><dd>{at ? stamp(at) : '—'}</dd></div>)}
    </dl>
    {isActive(task) && <div className="flex flex-wrap gap-2">
      <button onClick={() => edit({action: 'edit', task})}><Pencil size={15}/>Modifică</button>
      <button className="dt-red" onClick={() => edit({action: 'cancel', task})}><X size={15}/>Anulează</button>
    </div>}
    {task.status === 'review' && <div className="flex flex-wrap gap-2">
      <button className="dt-primary" onClick={() => edit({action: 'reschedule', task})}><CalendarClock size={15}/>Reprogramează</button>
      <button onClick={() => edit({action: 'close', task})}><Check size={15}/>Închide verificarea</button>
    </div>}
    <section className="border-t border-slate-200 pt-4">
      <h3 className="text-base mb-3">Istoric în ultimele 30 de zile</h3>
      {!timeline.length && <small>Nu există evenimente recente.</small>}
      <ol className="ml-2 pl-4 border-l border-cyan-200 space-y-4">
        {timeline.map((entry, i) => <li key={i} className="relative">
          <span className="absolute -left-[1.34rem] top-1.5 w-2 h-2 rounded-full bg-cyan-700"/>
          <b>{entry.event === 'done' && task.kind === 'announcement' ? 'Am înțeles' : entry.event === 'done' && task.kind === 'cash' ? 'Încasat' : audit[entry.event] ?? entry.event}</b> {names.get(entry.driver_id ?? '')}
          <small>{stamp(entry.at)}{entry.paid_pence != null && task.kind === 'cash' && ' · încasat ' + pounds(entry.paid_pence)}</small>
          {entry.reason && <p>{entry.reason}</p>}
        </li>)}
      </ol>
    </section>
  </aside>;
}
