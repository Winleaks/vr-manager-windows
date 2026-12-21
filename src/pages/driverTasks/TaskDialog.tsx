import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, Check, Search, X } from 'lucide-react';
import { api } from '../../shared/api';
import {
  address, amountPence, kinds, matches, pounds, prepareCommand, schedules, today, weekdays,
  type Change, type Kind, type Rule, type Schedule, type Store, type Task, type TaskSnapshot,
} from '../../shared/driverTasks';

export type Editor =
  | {action: 'create'; kind: Kind}
  | {action: 'edit' | 'cancel' | 'close' | 'reschedule'; task: Task}
  | {action: 'toggle' | 'rule_edit'; rule: Rule};

type Selection = Record<string, {amount: string; note: string}>;
const blank = {amount: '', note: ''};

function DayPicker({days, setDays}: {days: number[]; setDays: (next: number[]) => void}) {
  return <fieldset className="flex flex-wrap gap-2">
    <legend className="mb-2 font-semibold">Zile de încasare</legend>
    {weekdays.map((day, index) => {
      const n = index + 1;
      return <button type="button" key={day} aria-pressed={days.includes(n)}
        onClick={() => setDays(days.includes(n) ? days.filter(d => d !== n) : [...days, n].sort())}>{day}</button>;
    })}
  </fieldset>;
}

type Availability = Map<string, boolean | undefined>;
function Status({id, availability}: {id?: string | null; availability: Availability}) {
  if (!id) return null;
  const active = availability.get(id);
  return <span className={'inline-flex rounded-full px-2 py-0.5 text-xs font-medium ' +
    (active ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900')}>
    {active ? 'Notificări active' : active === false ? 'Notificări inactive' : 'Statut necunoscut'}
  </span>;
}

function StorePicker({stores, names, availability, selected, setSelected}: {
  stores: Store[]; availability: Availability; names: Map<string, string>; selected: Selection; setSelected: (next: Selection) => void;
}) {
  const [query, setQuery] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [driver, setDriver] = useState('');
  const [route, setRoute] = useState('');
  const routes = [...new Set(stores.map(s => s.route).filter((r): r is string => !!r))].sort();
  const visible = stores.filter(s =>
    (!selectedOnly || selected[s.id]) && (!driver || driver === (s.driver_id || '-')) && (!route || s.route === route)
    && matches(query, s.name, s.company, s.address, s.postcode, s.route, names.get(s.driver_id ?? '')));
  function select(items: Store[], checked: boolean) {
    const next = {...selected};
    for (const s of items) {
      if (checked) next[s.id] ??= blank;
      else delete next[s.id];
    }
    setSelected(next);
  }
  const eligible = visible.filter(s => availability.get(s.driver_id ?? '') === true);
  const all = eligible.length > 0 && eligible.every(s => !!selected[s.id]);
  const count = Object.keys(selected).length;
  return <section className="space-y-3">
    <div className="flex flex-wrap gap-2">
      <label className="dt-search flex-1 min-w-52"><Search size={17}/><input type="search" aria-label="Caută magazine"
        placeholder="Magazin, firmă, adresă, cod poștal, rută sau șofer" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => {if (e.key === 'Enter') e.preventDefault();}}/></label>
      <select aria-label="Rută" value={route} onChange={e => setRoute(e.target.value)}>
        <option value="">Toate rutele</option>{routes.map(r => <option key={r}>{r}</option>)}
      </select>
      <select aria-label="Șofer alocat" value={driver} onChange={e => setDriver(e.target.value)}>
        <option value="">Toți șoferii</option><option value="-">Fără șofer</option>
        {[...names].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </div>
    <div className="flex gap-4 flex-wrap items-center justify-between">
      <label className="flex items-center gap-2"><input type="checkbox" checked={all} disabled={!eligible.length}
        onChange={e => select(eligible, e.target.checked)}/>Magazine cu notificări active ({eligible.length})</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={selectedOnly}
        onChange={e => setSelectedOnly(e.target.checked)}/>Doar selecția ({count})</label>
    </div>
    <div className="dt-rows max-h-[35vh] overflow-auto">
      {!visible.length && <p className="p-5">Niciun magazin găsit. Verifică filtrele și data.</p>}
      {visible.map(s => {
        const row = selected[s.id];
        return <div className={row ? 'bg-cyan-50' : ''} key={s.id}>
          <label className="flex items-center gap-3 p-3 cursor-pointer">
            <input type="checkbox" aria-label={s.name} disabled={!row && !availability.get(s.driver_id ?? '')} checked={!!row} onChange={e => select([s], e.target.checked)}/>
            <span className="flex-1"><b>{s.name}</b> {s.company && s.name !== s.company && <span>· {s.company}</span>}
              <small>{address(s)}</small></span>
            <span className="text-right">{names.get(s.driver_id ?? '') ?? 'Fără șofer'}<small>{s.route ?? 'Fără rută'}</small><Status id={s.driver_id} availability={availability}/></span>
            <span className="text-right min-w-24">{s.outstanding_pence == null ? '—' : pounds(s.outstanding_pence)}<small>Sold firmă</small></span>
          </label>
          {row && <div className="flex gap-2 pb-3 px-3 pl-10">
            <input className="w-36" aria-label={'Suma pentru ' + s.name} placeholder="Sumă £ (opțional)" inputMode="decimal"
              value={row.amount} onChange={e => setSelected({...selected, [s.id]: {...row, amount: e.target.value}})}/>
            <input className="flex-1" aria-label={'Notă pentru ' + s.name} placeholder="Notă pentru acest magazin" maxLength={1000}
              value={row.note} onChange={e => setSelected({...selected, [s.id]: {...row, note: e.target.value}})}/>
          </div>}
        </div>;
      })}
    </div>
  </section>;
}

export function TaskDialog({editor, data, dismiss, saved, refresh}: {
  editor: Editor; data: TaskSnapshot; dismiss: () => void; saved: (recurring: boolean) => void; refresh: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previous = useRef<ReturnType<typeof prepareCommand> | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const {action} = editor;
  const task = 'task' in editor ? editor.task : undefined;
  const rule = 'rule' in editor ? editor.rule : undefined;
  const item = task ?? rule;
  const [kind, setKind] = useState<Kind>(editor.action === 'create' ? editor.kind : task?.kind ?? 'cash');
  const cash = kind === 'cash';
  const [title, setTitle] = useState(item?.title ?? (cash ? 'Încasare de la magazin' : ''));
  const [note, setNote] = useState(item?.note ?? '');
  const requested = action === 'reschedule' ? Math.max(0, (task?.amount_pence ?? 0) - (task?.paid_pence ?? 0)) : item?.amount_pence;
  const [amount, setAmount] = useState(requested ? (requested / 100).toFixed(2) : '');
  const [schedule, setSchedule] = useState<Schedule>(item?.schedule ?? (cash ? 'next_delivery' : 'shift'));
  const earliest = action === 'reschedule' && task?.day && task.day >= today()
    ? new Date(Date.parse(task.day) + 86400000).toISOString().slice(0,10) : today();
  const [day, setDay] = useState(earliest);
  const [days, setDays] = useState<number[]>(rule?.weekdays ?? []);
  const [selected, setSelected] = useState<Selection>({});
  const [drivers, setDrivers] = useState<string[]>([]);
  const [catalog, setCatalog] = useState<{day: string; stores: Store[]; drivers: TaskSnapshot["drivers"]}>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [preview, setPreview] = useState<Extract<Change, {action: 'create'}>>();
  const dated = ((action === 'create' && schedule === 'date') || action === 'reschedule') && day !== today();
  const stores = dated ? (catalog?.day === day ? catalog.stores : undefined) : data.stores;
  const storeMap = new Map(stores?.map(s => [s.id, s]));
  const roster = dated && catalog?.day === day ? catalog.drivers : data.drivers;
  const names = new Map(roster.map(d => [d.id, d.name]));
  const availability: Availability = new Map(roster.map(d => [d.id, d.notifications_active === true ? true : d.notifications_active === false ? false : undefined]));
  const activeIds = roster.filter(d => d.notifications_active === true).map(d => d.id);
  const eligibleStore = (id: string) => availability.get(storeMap.get(id)?.driver_id ?? '') === true;
  const missingStores = !!stores && Object.keys(selected).some(id => !eligibleStore(id));
  const checkRecipient = action === 'reschedule' || action === 'edit' || (action === 'toggle' && !rule?.enabled);
  const targetId = rule ? storeMap.get(rule.store_id)?.driver_id
    : task?.store_id && (action === 'reschedule' || !task.driver_id) ? storeMap.get(task.store_id)?.driver_id : task?.driver_id;
  const blocked = action === 'create' ? (cash ? missingStores : drivers.some(id => !availability.get(id)))
    : checkRecipient && !!stores && !availability.get(targetId ?? '');
  const empty = action === 'create' && !(cash ? Object.keys(selected).length : drivers.length);
  const caption = {
    create: cash ? 'Cerere de încasare' : 'Mesaj pentru șoferi', edit: 'Modifică cererea',
    rule_edit: 'Modifică regula', toggle: rule?.enabled ? 'Suspendă regula' : 'Reactivează regula',
    cancel: 'Anulează cererea', close: 'Închide verificarea', reschedule: 'Reprogramează cererea',
  }[action];
  const changesText = action === 'edit' || action === 'rule_edit' || action === 'create';
  const changed = task ? !data.tasks.some(t => t.id === task.id && t.version === task.version && t.status === task.status)
    : rule && !data.rules.some(r => JSON.stringify(rule) === JSON.stringify(r));

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useEffect(() => {
    if (!dated || !day) return;
    let active = true;
    setLoadFailed(false);
    setCatalog(undefined);
    api.driverTasks.snapshot(day).then(result => {
      if (active) setCatalog({day, stores: result.stores, drivers: result.drivers});
    }).catch(() => { if (active) setLoadFailed(true); });
    return () => { active = false; };
  }, [day, dated, retry, data]);

  function buildChange(): Change {
    const content = {title: title.trim(), note: note.trim()};
    if (changesText && !content.title) throw new Error('Completează titlul.');
    if (changesText && schedule === 'weekly' && !days.length) throw new Error('Alege cel puțin o zi.');
    switch (editor.action) {
      case 'toggle': return {action: 'toggle', id: editor.rule.id, enabled: !editor.rule.enabled};
      case 'close': case 'cancel': return {action: editor.action, id: editor.task.id, version: editor.task.version};
      case 'reschedule': return {action: 'reschedule', id: editor.task.id, version: editor.task.version, day, amount_pence: amountPence(amount)};
      case 'edit': return {action: 'edit', ...content, id: editor.task.id, version: editor.task.version, amount_pence: amountPence(amount)};
      case 'rule_edit': return {action: 'rule_edit', ...content, id: editor.rule.id, amount_pence: amountPence(amount),
        weekdays: schedule === 'weekly' ? days : []};
      case 'create': {
        if (!cash) {
          if (!drivers.length || drivers.some(id => !names.has(id))) throw new Error('Verifică lista de șoferi selectați.');
          return {action: 'create', ...content, kind, drivers, schedule};
        }
        const entries = Object.entries(selected);
        if (!entries.length) throw new Error('Selectează cel puțin un magazin.');
        const targets = entries.map(([store_id, row]) => {
          const store = storeMap.get(store_id);
          if (!store) throw new Error('Un magazin nu mai este disponibil. Reia selecția.');
          const memo = row.note.trim();
          if ((memo + content.note).length + (memo && content.note ? 1 : 0) > 1000) throw new Error(store.name + ' · Scurtează notele la 1.000 de caractere în total.');
          try {return {store_id, note: [content.note, memo].filter(Boolean).join('\n'), amount_pence: amountPence(row.amount)};}
          catch {throw new Error(store.name + ' · Verifică suma în £. Folosește maximum două zecimale.');}
        });
        return {action: 'create', ...content, kind, schedule, stores: targets,
          ...(schedule === 'date' && {day}), ...(schedule === 'weekly' && {weekdays: days})};
      }
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || changed || blocked || empty || (dated && !stores)) return;
    setError('');
    try {
      const change = buildChange();
      if (change.action === 'create' && !preview) {
        setPreview(change);
        return;
      }
      setBusy(true);
      const command = prepareCommand(change, previous.current);
      previous.current = command;
      await api.driverTasks.submit(command);
      saved(change.action === 'create' && ['every_delivery', 'weekly'].includes(change.schedule));
    } catch (err) {
      const msg = err instanceof Error ? err.message.replace(/^.*?Error: /, '') : 'Verifică starea conexiunii.';
      setError(msg + (previous.current ? ' Verifică istoricul înainte de a modifica solicitarea.' : ''));
      if (previous.current) refresh();
    } finally { setBusy(false); }
  }

  return <dialog ref={dialog} aria-labelledby="dt-title" onCancel={e => {e.preventDefault(); if (!busy) dismiss();}}>
    <form onSubmit={submit} className="flex flex-col max-h-[92vh]">
      <header className="flex items-center justify-between gap-4 border-b border-slate-200 p-5">
        <h2 id="dt-title">{preview ? 'Confirmă destinatarii' : caption}</h2>
        <button type="button" aria-label="Închide" disabled={busy} onClick={dismiss}><X size={17}/></button>
      </header>
      <div className="dt-dialog-scroll"><fieldset className="space-y-4" disabled={busy}>
        {preview ? <>
          <div><b>{preview.title}</b> · {schedules[schedule]} {preview.day} {preview.weekdays?.map(n => weekdays[n-1]).join(', ')}
            {!cash && <p className="whitespace-pre-wrap">{preview.note}</p>}</div>
          <div className="dt-rows">
            {preview.drivers?.map(id => <div className="p-3" key={id}>{names.get(id)} <Status id={id} availability={availability}/></div>)}
            {preview.stores?.map(s => {
              const store = storeMap.get(s.store_id);
              return <div className="p-3" key={s.store_id}><b>{store?.name}</b> · {s.amount_pence == null ? 'Fără sumă fixă' : pounds(s.amount_pence)}
                <small>{store && address(store)} · {names.get(store?.driver_id ?? '') ?? 'Fără șofer alocat'} <Status id={store?.driver_id} availability={availability}/></small><p className="whitespace-pre-wrap">{s.note}</p></div>;
            })}
          </div>
          {cash && <p>Șoferul depinde de ruta din ziua livrării. Cererea nu înregistrează automat o plată.</p>}
          {schedule === 'now' && <p className="text-amber-900">Trimiterea imediată poate notifica șoferii și în afara turei.</p>}
        </> : <>
          {item && <div><b>{item.title}</b> · {task?.store_name ?? storeMap.get(rule?.store_id ?? '')?.name ?? names.get(task?.driver_id ?? '')}
            {task?.reason && <p>{task.reason}</p>}</div>}
          {action === 'cancel' && <p>Cererea nu va mai fi disponibilă șoferului. Istoricul se păstrează.</p>}
          {action === 'toggle' && <p>Schimbarea se aplică livrărilor viitoare. Verifică separat cererile deja create.</p>}
          {action === 'close' && <p>Închizi verificarea fără o nouă cerere. Încasările deja înregistrate se păstrează.</p>}
          {action === 'reschedule' && <p>Verificarea se închide și se creează o cerere nouă. {cash && 'Verifică suma rămasă după încasarea de ' + pounds(task?.paid_pence ?? 0) + '.'}</p>}
          {action === 'create' && <div className="flex gap-3 flex-wrap">
            {cash && <label className="flex-1">Titlu<input className="w-full" required maxLength={140} value={title} onChange={e => setTitle(e.target.value)}/></label>}
            {!cash && <label>Tip mesaj<select value={kind} onChange={e => setKind(e.target.value as Kind)}>
              {(['task','purchase','announcement'] as const).map(k => <option value={k} key={k}>{kinds[k]}</option>)}
            </select></label>}
            <label>Trimitere<select value={schedule} onChange={e => setSchedule(e.target.value as Schedule)}>
              {(cash ? ['now','date','next_delivery','weekly','every_delivery'] as const : ['now','shift'] as const)
                .map(s => <option value={s} key={s}>{schedules[s]}</option>)}
            </select></label>
          </div>}
          {(action === 'reschedule' || (action === 'create' && schedule === 'date')) &&
            <label>Data în Londra<input type="date" required min={earliest} value={day} onChange={e => setDay(e.target.value)}/></label>}
          {changesText && <>
            {schedule === 'weekly' && action !== 'edit' && <DayPicker days={days} setDays={setDays}/>}
            {!(action === 'create' && cash) && <label>Titlu<input className="w-full" required maxLength={140} value={title} onChange={e => setTitle(e.target.value)}/></label>}
            <label>{cash && action === 'create' ? 'Notă comună (opțională)' : 'Detalii (opțional)'}
              <textarea rows={cash ? 1 : 2} maxLength={1000} value={note} onChange={e => setNote(e.target.value)}/></label>
          </>}
          {cash && (action === 'edit' || action === 'rule_edit' || action === 'reschedule') &&
            <label>Sumă solicitată în £ (opțional)<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)}/></label>}
          {action === 'create' && cash && <p className="text-slate-600 text-sm">
            Alocări pentru {(schedule === 'date' ? day : today()).split('-').reverse().join('.')} · Soldul afișat este al firmei. Completează suma doar dacă vrei să indici cât trebuie încasat.
          </p>}
          {missingStores && <button type="button" onClick={() => setSelected(Object.fromEntries(Object.entries(selected).filter(([id]) => eligibleStore(id))))}>
            Elimină magazinele indisponibile din selecție
          </button>}
          {action === 'create' && cash && (stores ? <StorePicker stores={stores} names={names} availability={availability} selected={selected} setSelected={setSelected}/>
            : loadFailed ? <button type="button" onClick={() => setRetry(v => v + 1)}>Reîncarcă magazinele</button> : <p>Se încarcă rutele…</p>)}
          {action === 'create' && !cash && <>
            <label className="flex gap-2 items-center"><input type="checkbox" disabled={!activeIds.length}
              checked={!!activeIds.length && activeIds.every(id => drivers.includes(id))}
              onChange={e => setDrivers(e.target.checked ? activeIds : [])}/>Șoferi cu notificări active ({activeIds.length} din {names.size})</label>
            {!names.size && <p>Nu există șoferi disponibili.</p>}
            <div className="grid sm:grid-cols-2 gap-2">
              {[...names].map(([id, name]) => <label key={id} className="flex gap-3 border border-slate-200 p-3 rounded-lg">
                <input type="checkbox" disabled={!drivers.includes(id) && !availability.get(id)} checked={drivers.includes(id)} onChange={e => setDrivers(e.target.checked ? [...drivers, id] : drivers.filter(d => d !== id))}/><span className="flex-1">{name}</span><Status id={id} availability={availability}/>
              </label>)}
            </div>
          </>}
        </>}
      </fieldset></div>
      <footer className="border-t border-slate-200 p-4 space-y-3">
        {checkRecipient && (stores ? <div>{names.get(targetId ?? '') ?? 'Fără șofer'} <Status id={targetId} availability={availability}/></div>
          : loadFailed ? <button type="button" onClick={() => setRetry(v => v + 1)}>Reîncarcă rutele</button> : <p>Se încarcă rutele…</p>)}
        {blocked && <p role="alert" className="text-amber-900">{action === 'reschedule' ? 'Alege o zi cu un șofer care are notificările active.' : checkRecipient ? 'Șoferul nu poate primi notificări.' : 'Elimină destinatarii indisponibili din selecție.'}</p>}
        {(changed || error) && <p role="alert" className="text-red-800">{changed ? 'Starea s-a schimbat. Închide fereastra și verifică lista actualizată.' : error}</p>}
        <div className="flex flex-wrap items-center justify-end gap-3">
          {action === 'create' && <b className="mr-auto">{cash ? (Object.keys(selected).length === 1 ? '1 magazin' : Object.keys(selected).length + ' magazine') : (drivers.length === 1 ? '1 șofer' : drivers.length + ' șoferi')}</b>}
          <button type="button" disabled={busy} onClick={() => preview ? setPreview(undefined) : dismiss()}>{preview ? 'Înapoi' : 'Renunță'}</button>
          <button className={action === 'cancel' ? 'dt-danger' : 'dt-primary'} disabled={busy || changed || blocked || empty || (dated && !stores)}>
            {busy ? 'Se salvează…' : action === 'create' ? preview ? 'Confirmă trimiterea' : 'Verifică selecția' : caption}
            {action === 'create' && !preview ? <ArrowRight size={16}/> : <Check size={16}/>}
          </button>
        </div>
      </footer>
    </form>
  </dialog>;
}
