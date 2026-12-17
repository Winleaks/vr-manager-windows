import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle, ArrowLeft, Banknote, CalendarDays, CheckCheck, ChevronRight, CircleDashed,
  MessageSquarePlus, Pause, Pencil, Play, RefreshCw, Search, Truck,
} from 'lucide-react';
import { api } from '../shared/api';
import {
  address, isActive, kinds, matches, needsReview, pounds, schedules, stamp, statuses, today, weekdays,
  type Task, type TaskSnapshot,
} from '../shared/driverTasks';
import { PartialBalance, PaymentStatus, TaskDetails } from './driverTasks/TaskDetails';
import { TaskDialog, type Editor } from './driverTasks/TaskDialog';
import './driverTasks/styles.css';

const tabs = {active: 'Active', review: 'De verificat', rules: 'Reguli recurente', history: 'Istoric'};
type Tab = keyof typeof tabs;
const inTab = (t: Task, tab: Tab) => tab === 'history' || (tab === 'active' ? isActive(t) : needsReview(t));

function useMonitor() {
  const [data, setData] = useState<TaskSnapshot>();
  const [timestamp, setTimestamp] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const generation = useRef(0);
  const pending = useRef(false);
  const awaitingService = useRef(false);

  const refresh = useCallback(async (manual = true) => {
    if (!manual && (awaitingService.current || pending.current || document.hidden)) return;
    const current = ++generation.current;
    pending.current = true;
    setLoading(true);
    try {
      const state = await api.system.getDeviceRole();
      if (current !== generation.current) return;
      if (state.role !== 'writer') {
        setData(undefined);
        setDenied(true);
        return;
      }
      setDenied(false);
      const result = await api.driverTasks.snapshot();
      if (current !== generation.current) return;
      awaitingService.current = false;
      setData(result);
      setTimestamp(new Date().toLocaleTimeString('ro-RO', {timeZone: 'Europe/London'}));
      setError('');
    } catch (err) {
      if (current !== generation.current) return;
      const message = err instanceof Error ? err.message : '';
      if (/Missing or unknown action|funcția este suspendată|tasks_disabled/i.test(message)) {
        awaitingService.current = true;
        setData(undefined);
        setTimestamp('');
        setError('Panoul Șoferi este pregătit pe acest calculator. Trimiterea cererilor de încasare, a sarcinilor și a anunțurilor va fi disponibilă după activarea serviciului. Apasă „Actualizează” pentru a verifica din nou.');
        return;
      }
      if (/Writer neautorizat|doar pentru vizualizare|Numai Writer|s-a schimbat rolul/i.test(message)) {
        setData(undefined);
        setDenied(true);
      }
      setError('Nu s-a putut actualiza lista. Verifică accesul Writer, conexiunea și configurarea modulului.');
    } finally {
      if (current === generation.current) {
        pending.current = false;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const invalidate = () => {
      ++generation.current;
      pending.current = false;
    };
    const tick = () => {void refresh(false);};
    const reconnect = () => {if (!document.hidden) void refresh();};
    tick();
    let hint: number | undefined;
    const unsubscribe = api.driverTasks.onChanged(() => {
      if (document.hidden) return;
      window.clearTimeout(hint);
      hint = window.setTimeout(reconnect, 350);
    });
    const timer = window.setInterval(tick, 60000);
    document.addEventListener('visibilitychange', reconnect);
    window.addEventListener('online', reconnect);
    return () => {
      invalidate();
      unsubscribe();
      window.clearTimeout(hint);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', reconnect);
      window.removeEventListener('online', reconnect);
    };
  }, [refresh]);
  return {data, timestamp, error, loading, denied, refresh};
}

export function DriverTasks() {
  const {data, timestamp, error, loading, denied, refresh} = useMonitor();
  const [tab, setTab] = useState<Tab>('active');
  const [query, setQuery] = useState('');
  const [driver, setDriver] = useState('');
  const [kind, setKind] = useState('');
  const [day, setDay] = useState('');
  const [selected, setSelected] = useState('');
  const [editor, setEditor] = useState<Editor>();
  const [success, setSuccess] = useState('');
  const names = new Map(data?.drivers.map(d => [d.id, d.name]));
  const stores = new Map(data?.stores.map(s => [s.id, s]));
  const tasks = data?.tasks ?? [];
  const visible = tasks.filter(t => {
    if (tab === 'rules' || !inTab(t, tab) || (kind && kind !== t.kind) || (driver && driver !== (t.driver_id || '-'))) return false;
    if (day && day !== (t.day ?? today(new Date(t.created_at)))) return false;
    const store = stores.get(t.store_id ?? '');
    return matches(query, t.title, t.note, t.store_name, t.address, t.postcode, t.reason, store?.company, store?.route, names.get(t.driver_id ?? ''));
  });
  const rules = data?.rules.filter(r => {
    const store = stores.get(r.store_id);
    return matches(query, r.title, r.note, store?.name, store?.company, store?.address, store?.postcode, store?.route, names.get(store?.driver_id ?? ''));
  }) ?? [];
  const focus = visible.find(t => t.id === selected) ?? visible[0];
  const active = tasks.filter(isActive);
  const review = tasks.filter(needsReview);
  const currentDay = today();
  const completed = tasks.filter(t => t.status === 'done' && t.completed_at && today(new Date(t.completed_at)) === currentDay);
  const cards = [
    {icon: CircleDashed, label: 'Active', count: active.length, hint: active.filter(t => t.status === 'queued').length + ' programate', color: 'text-cyan-800'},
    {icon: CheckCheck, label: 'Deschise de șofer', count: active.filter(t => t.opened_at).length, hint: 'Dintre cele active', color: 'text-indigo-700'},
    {icon: AlertCircle, label: 'De verificat', count: review.length, hint: 'Inclusiv conflicte de încasare', color: review.length ? 'text-amber-800' : 'text-slate-600'},
    {icon: CalendarDays, label: 'Finalizate azi', count: completed.length, hint: 'Ora Londrei', color: 'text-emerald-700'},
  ];
  function switchTab(next: Tab) {
    setTab(next);
    setDriver(''); setDay(''); setKind(''); setQuery(''); setSelected('');
  }
  function edit(next: Editor) {
    setSuccess('');
    setEditor(next);
  }
  function saved(recurring: boolean) {
    if (editor?.action === 'create') {
      switchTab(recurring ? 'rules' : 'active');
      setSuccess(recurring ? 'Regulile au fost salvate.' : 'Solicitarea a fost salvată.');
    } else {
      setSuccess('Modificarea a fost salvată.');
    }
    setEditor(undefined);
    void refresh();
  }

  return <main className="driver-tasks min-h-screen bg-slate-50 text-slate-900">
    <header className="bg-slate-900 text-white">
      <div className="dt-wrap py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-5">
          <Link to="/" className="flex items-center gap-2 text-slate-200 hover:text-white"><ArrowLeft size={18}/>Hub</Link>
          <h1 className="flex items-center gap-3 border-l pl-5 border-slate-700 text-2xl"><Truck className="text-cyan-300"/>Șoferi</h1>
        </div>
        <div className="flex items-center gap-4">
          {!!timestamp && !denied && <span className="text-sm text-slate-200">Ultima actualizare · {timestamp}</span>}
          <button disabled={loading} onClick={() => void refresh()}><RefreshCw size={16} className={loading ? 'animate-spin' : ''}/>Actualizează</button>
        </div>
      </div>
    </header>
    <div className="dt-wrap py-6 space-y-5">
      {denied ? <p role="alert" className="dt-panel p-6">Modulul Șoferi este disponibil doar pe calculatorul Writer autorizat.</p>
        : error && <p role="alert" className="p-4 bg-amber-50 border border-amber-200 text-amber-950 rounded-lg">
          {error} {data && 'Datele afișate pot fi vechi.'}</p>}
      {!data && loading && <p role="status">Se încarcă sarcinile și alocările…</p>}
      {data && <>
        <div className="flex justify-between gap-4 flex-wrap items-center">
          <h2>Activitate șoferi</h2>
          <div className="flex gap-3 flex-wrap">
            <button onClick={() => edit({action: 'create', kind: 'task'})}><MessageSquarePlus size={18}/>Mesaj nou</button>
            <button className="dt-primary" onClick={() => edit({action: 'create', kind: 'cash'})}><Banknote size={18}/>Cere încasare</button>
          </div>
        </div>
        {success && <p role="status" className="p-3 rounded-lg bg-emerald-50 text-emerald-900">{success}</p>}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {cards.map(card => <div key={card.label} className="dt-panel p-4">
            <div className={'flex items-center justify-between gap-2 font-semibold ' + card.color}>{card.label}<card.icon size={19}/></div>
            <div className="text-3xl font-bold mt-2 tabular-nums">{card.count}</div>
            <small>{card.hint}</small>
          </div>)}
        </div>
        <nav className="flex gap-2 flex-wrap" aria-label="Liste de sarcini">
          {(Object.keys(tabs) as Tab[]).map(key =>
            <button key={key} aria-pressed={tab === key} onClick={() => switchTab(key)}>{tabs[key]}</button>)}
        </nav>
        <div className="flex gap-2 flex-wrap">
          <label className="dt-search min-w-52 flex-1"><Search size={17}/><input value={query} type="search" aria-label="Caută în listă"
            placeholder="Caută după magazin, șofer, adresă sau text…" onChange={e => setQuery(e.target.value)}/></label>
          {tab !== 'rules' && <>
            <select aria-label="Filtrează după tip" value={kind} onChange={e => setKind(e.target.value)}>
              <option value="">Toate tipurile</option>
              {Object.entries(kinds).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select>
            <select aria-label="Filtrează după șofer" value={driver} onChange={e => setDriver(e.target.value)}>
              <option value="">Toți șoferii</option><option value="-">Fără șofer</option>
              {[...names].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
            <input type="date" aria-label="Ziua programată sau a creării" title="Ziua programată sau a creării" value={day} onChange={e => setDay(e.target.value)}/>
          </>}
          {(query || kind || driver || day) && <button onClick={() => switchTab(tab)}>Șterge filtrele</button>}
        </div>
        {tab === 'rules' ? <div className="dt-rows">
          {!rules.length && <p className="p-8 text-center">Nu există reguli pentru selecția curentă.</p>}
          {rules.map(rule => {
            const s = stores.get(rule.store_id);
            return <div className="flex flex-wrap items-center gap-4 p-4" key={rule.id}>
              <div className="flex-1 min-w-44"><b>{s?.name ?? 'Magazin indisponibil'}</b><small>{s && address(s)}</small>
                <span>{rule.title}</span><small>{rule.note}</small></div>
              <div className="flex-1 min-w-40">{schedules[rule.schedule]}
                <small>{rule.weekdays?.map(n => weekdays[n - 1]).join(', ')}</small>
                <b>{rule.amount_pence == null ? 'Fără sumă fixă' : pounds(rule.amount_pence)}</b>
              </div>
              <div className="w-40"><b>{rule.enabled ? 'Activă' : 'Suspendată'}</b>
                {rule.blocked && <small className="dt-red">Blocată până la verificare</small>}</div>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => edit({action: 'rule_edit', rule})}><Pencil size={15}/>Modifică</button>
                <button onClick={() => edit({action: 'toggle', rule})}>{rule.enabled ? <Pause size={15}/> : <Play size={15}/>}{rule.enabled ? 'Suspendă' : 'Reactivează'}</button>
              </div>
            </div>;
          })}
        </div> : <>
          <p className="text-slate-600 text-sm">{visible.length === 1 ? '1 rezultat' : visible.length + ' rezultate'}{tab === 'history' && ' · Ultimele 30 de zile și toate cererile în curs'}</p>
          <div className="dt-results grid xl:grid-cols-[minmax(0,1fr)_26rem] gap-4 items-start">
            <div className="dt-rows max-h-[58vh] overflow-auto">
              {!visible.length && <p className="text-center p-10">{tab === 'review' ? 'Nicio cerere de verificat.' : 'Nicio cerere pentru selecția curentă.'}</p>}
              {visible.map(t => <button key={t.id} className="dt-task" aria-pressed={focus?.id === t.id} onClick={() => setSelected(t.id)}>
                <span><small>{kinds[t.kind]} · {t.day?.split('-').reverse().join('.') ?? schedules[t.schedule]}</small>
                  <b>{t.store_name || t.title}</b><small className="line-clamp-2">{t.store_name ? address(t) : t.note}</small>
                  {tab === 'history' && <small>{stamp(t.created_at)}</small>}</span>
                <span>{names.get(t.driver_id ?? '') ?? 'Nealocată'}<small>{t.opened_at ? 'Deschisă' : t.received_at ? 'Primită' : 'Fără confirmare'}</small></span>
                <span><b className={needsReview(t) ? 'text-amber-800' : ''}>{statuses[t.status]}</b>
                  {t.kind === 'cash' && <small>{pounds(t.paid_pence ?? 0)}{t.amount_pence != null ? ' / ' + pounds(t.amount_pence) : ' · Fără sumă fixă'}</small>}
                  <PartialBalance task={t}/>
                  <PaymentStatus task={t}/></span>
                <ChevronRight size={16}/>
              </button>)}
            </div>
            {focus && <TaskDetails task={focus} names={names} history={data.history} edit={edit}/>}
          </div>
        </>}
        {editor && <TaskDialog editor={editor} data={data} dismiss={() => setEditor(undefined)} saved={saved} refresh={() => void refresh()}/>}
      </>}
    </div>
  </main>;
}
