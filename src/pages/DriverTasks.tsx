import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle, ArrowLeft, Banknote, CalendarDays, CheckCheck, ChevronRight, CircleDashed,
  History, LayoutDashboard, Repeat, MessageSquarePlus, Pause, Pencil, Play, RefreshCw, Search, Truck,
} from 'lucide-react';
import { api } from '../shared/api';
import {
  address, isAcknowledged, isActive, kinds, londonTime, matches, needsReview, pounds, responsible, schedules, stamp, taskStatus, today, weekdays,
  type TaskSnapshot,
} from '../shared/driverTasks';
import { PartialBalance, PaymentStatus, TaskDetails } from './driverTasks/TaskDetails';
import { TaskDialog, type Editor } from './driverTasks/TaskDialog';
import './driverTasks/styles.css';

const tabs = {active: 'Active', review: 'De verificat', rules: 'Reguli recurente', history: 'Istoric'};
type Tab = keyof typeof tabs;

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
  const active = tasks.filter(isActive);
  const review = tasks.filter(needsReview);
  const currentDay = today();
  const completed = tasks.filter(t => t.status === 'done' && t.completed_at && today(new Date(t.completed_at)) === currentDay);
  const acknowledged = completed.filter(isAcknowledged);
  const rows = tab === 'active' ? [...active, ...acknowledged] : tab === 'review' ? review : tab === 'history' ? tasks : [];
  const visible = rows.filter(t => {
    if ((kind && kind !== t.kind) || (driver && driver !== (responsible(t) || '-'))) return false;
    if (day && day !== (t.day ?? today(new Date(t.created_at)))) return false;
    const store = stores.get(t.store_id ?? '');
    return matches(query, t.title, t.note, t.store_name, t.address, t.postcode, t.reason, store?.company, store?.route, names.get(t.driver_id ?? ''), names.get(responsible(t) ?? ''));
  });
  const rules = data?.rules.filter(r => {
    const store = stores.get(r.store_id);
    return matches(query, r.title, r.note, store?.name, store?.company, store?.address, store?.postcode, store?.route, names.get(store?.driver_id ?? ''));
  }) ?? [];
  const focus = visible.find(t => t.id === selected) ?? visible[0];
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

  const icons = { active: LayoutDashboard, review: AlertCircle, rules: Repeat, history: History };
  return <div className="driver-tasks flex bg-slate-50 overflow-hidden font-sans">
    <aside className="dt-sidebar w-64 shrink-0 bg-slate-900 text-white flex flex-col shadow-xl z-10 relative">
      <div className="p-6 text-xl font-bold border-b border-slate-800 flex items-center gap-3">
        <div className="w-8 h-8 bg-cyan-600 rounded-lg flex items-center justify-center"><Truck size={18}/></div>
        Șoferi
      </div>
      <nav className="flex-1 p-4 space-y-1 overflow-y-auto" aria-label="Activitate șoferi">
        <Link to="/" className="flex items-center gap-3 p-3 rounded-lg font-medium text-slate-400 hover:text-white hover:bg-slate-800 transition-colors mb-4">
          <ArrowLeft size={20}/> Înapoi la Hub
        </Link>
        {data && (Object.keys(tabs) as Tab[]).map(key => {
          const Icon = icons[key];
          return <button key={key} aria-pressed={tab === key} onClick={() => switchTab(key)}
            className={`w-full flex items-center gap-3 p-3 rounded-lg font-medium transition-colors ${tab === key ? 'bg-cyan-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
            <Icon size={20}/>{tabs[key]}
            {key === 'review' && review.length > 0 && <span aria-hidden="true" className="ml-auto bg-amber-100 text-amber-900 rounded-full px-2 text-sm">{review.length}</span>}
          </button>;
        })}
      </nav>
    </aside>
    <main className="dt-content min-h-0 min-w-0 flex-1 overflow-y-auto text-slate-900">
      <div className="p-4 lg:p-8 max-w-7xl mx-auto space-y-6">
        <header className="bg-white p-5 rounded-2xl shadow-sm border border-slate-200 flex flex-wrap gap-4 items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-cyan-100 text-cyan-700 flex items-center justify-center"><Truck size={24}/></div>
            <div>
              <h1 className="text-2xl font-bold text-slate-800">Activitate șoferi</h1>
              {!!timestamp && !denied && <p className="text-sm text-slate-500">Ultima actualizare · {timestamp}</p>}
            </div>
          </div>
          <div className="flex gap-2 flex-wrap">
            <button disabled={loading} onClick={() => void refresh()}><RefreshCw size={16} className={loading ? 'animate-spin' : ''}/>Actualizează</button>
            {data && <>
              <button onClick={() => edit({action: 'create', kind: 'task'})}><MessageSquarePlus size={18}/>Mesaj nou</button>
              <button className="dt-primary" onClick={() => edit({action: 'create', kind: 'cash'})}><Banknote size={18}/>Cere încasare</button>
            </>}
          </div>
        </header>
        {denied ? <p role="alert" className="dt-panel p-6">Modulul Șoferi este disponibil doar pe calculatorul Writer autorizat.</p>
          : error && <p role="alert" className="p-4 bg-amber-50 border border-amber-200 text-amber-950 rounded-lg">
            {error} {data && 'Datele afișate pot fi vechi.'}</p>}
        {!data && loading && <p role="status">Se încarcă notificările și alocările…</p>}
        {data && <>
          {success && <p role="status" className="p-3 rounded-lg bg-emerald-50 text-emerald-900">{success}</p>}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {cards.map(card => <div key={card.label} className="dt-panel p-5">
              <div className={'flex items-center justify-between gap-2 text-sm font-medium ' + card.color}>{card.label}<card.icon size={19}/></div>
              <div className="text-2xl text-slate-800 font-bold mt-2 tabular-nums">{card.count}</div>
              <small>{card.hint}</small>
            </div>)}
          </div>
          <div className="dt-panel p-4 flex gap-2 flex-wrap">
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
            <p className="text-slate-600 text-sm">{visible.length === 1 ? '1 rezultat' : visible.length + ' rezultate'}{tab === 'active' && ' · Cereri active și anunțuri confirmate azi'}{tab === 'history' && ' · Ultimele 30 de zile și toate cererile în curs'}</p>
            <div className="dt-results grid gap-4 items-start">
              <div className="dt-rows max-h-[58vh] overflow-auto">
                {!visible.length && <p className="text-center p-10">{tab === 'review' ? 'Nicio cerere de verificat.' : 'Nicio cerere pentru selecția curentă.'}</p>}
                {visible.map(t => <button key={t.id} className="dt-task" aria-pressed={focus?.id === t.id} onClick={() => setSelected(t.id)}>
                  <span><small>{kinds[t.kind]} · {t.day?.split('-').reverse().join('.') ?? schedules[t.schedule]}</small>
                    <b>{t.store_name || t.title}</b><small className="line-clamp-2">{t.store_name ? address(t) : t.note}</small>
                    {tab === 'history' && <small>{stamp(t.created_at)}</small>}</span>
                  <span>{names.get(responsible(t) ?? '') ?? 'Nealocată'}
                    <small>{responsible(t) !== t.driver_id ? 'Trimisă către ' + (names.get(t.driver_id ?? '') ?? '—')
                      : t.opened_at ? 'Deschisă' : t.received_at ? 'Primită' : 'Fără confirmare'}</small></span>
                  <span><b className={isAcknowledged(t) ? 'text-emerald-800' : needsReview(t) ? 'text-amber-800' : ''}>{taskStatus(t)}</b>
                    {isAcknowledged(t) && t.completed_at && <small className="text-emerald-800">
                      <time dateTime={t.completed_at}>{tab === 'history' ? stamp(t.completed_at) : londonTime(t.completed_at)}</time>
                    </small>}
                    {t.kind === 'cash' && <small>{pounds(t.paid_pence ?? 0)}{t.amount_pence != null ? ' / ' + pounds(t.amount_pence) : ' · Fără sumă fixă'}</small>}
                    {t.payments?.map((payment, i) => <small key={i}>
                      {payment.debt ? 'Încasat' : 'Nealocat'} · {pounds(payment.amount_pence)} · {names.get(payment.driver_id) ?? '—'} · {londonTime(payment.confirmed_at_ms)}
                    </small>)}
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
    </main>
  </div>;
}
