// Run after vite build with jsdom and @testing-library/dom available to Node.
// The fixture supplies a renderer bridge only. No real networking, IPC or notifications.
const {JSDOM} = require('jsdom');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {pathToFileURL} = require('node:url');
const dom = new JSDOM('<div id="root"></div>', {url:'https://fixture.invalid/#/soferi', pretendToBeVisual:true});
const {window} = dom;
for (const key of ['window','document','location','MutationObserver','HTMLElement','Element','Node','HTMLCanvasElement','HTMLAnchorElement','XMLHttpRequest','getComputedStyle','requestAnimationFrame']) {
  global[key] = window[key];
}
global.self = window;
global.fetch = () => assert.fail('Unexpected network access');
window.HTMLDialogElement.prototype.showModal ??= function(){ this.open = true; };
window.HTMLDialogElement.prototype.close ??= function(){ this.open = false; };
window.HTMLCanvasElement.prototype.getContext = () => null;
const {screen, fireEvent, waitFor, within} = require('@testing-library/dom');
const commands = [];
const drivers = [{id:'d1',name:'Ana',notifications_active:true}, {id:'d2',name:'Dan',notifications_active:true}, {id:'d3',name:'Ion',notifications_active:false}, {id:'d4',name:'Mia'}];
const stores = ['Nord','Sud','Vest','Est'].map((name,i) => ({
  id:'s'+i, name, company:'Fabrica', address:'Street', postcode:'SW1A 2AA', driver_id:'d'+(i+1), route:'Centru',
}));
const base = {created_at:'2026-12-16T18:20:00Z',title:'Plată',store_id:'s0',store_name:'Nord',amount_pence:4000,driver_id:'d1',day:'2026-12-16',kind:'cash',schedule:'date',version:3};
const snapshot = {
  drivers, stores,
  tasks:[{...base,id:'active',status:'open'}, {...base,id:'review',status:'review',amount_pence:12000,paid_pence:8000,reason:'Sumă parțială',cash_state:'CONFLICT'}],
  rules:[{...base,id:'r1',schedule:'weekly',weekdays:[1],enabled:true,blocked:true}],
  history:[{task_id:'review',event:'received',at:base.created_at}],
};
let signal, awaiting = true;
let role = 'viewer', calls = 0, fail = false, lose = true;
window.desktopApi = {
  driverTasks:{
    onChanged: fn => {signal=fn; return () => {signal=undefined;};},
    snapshot:async () => {calls++; if (awaiting) throw Error('Missing or unknown action'); if (fail) throw Error('offline'); return structuredClone(snapshot);},
    submit:async command => {commands.push(command); if (lose) {lose = false; throw Error('Răspuns pierdut');} return {ok:true};},
  },
  system:{
    getDeviceRole:async () => ({role}), rendererReady:async () => {}, getDocumentSyncStatus:async () => ({}),
    onDatabaseReplicaUpdated:() => () => {},
    onUpdateStateChanged:() => () => {}, getUpdateState:async () => ({}),
  },
  billing:{onVisibilityReady:()=>()=>{},getSyncOverview:async()=>({financial:{writer:role==='writer',pending:0,blocked:[]},documents:{pending:0}}),getPublicationStatus:async () => ({writer:true,pending:[]}),wakePublication:async () => {}},
  dailyCash:{wakeDriverCashSync:async () => {}},
};
const click = async (name, root = screen) => {
  fireEvent.click(root.getByRole('button',{name}));
  await new Promise(resolve => setImmediate(resolve));
};
const dialog = () => within(screen.getByRole('dialog'));
const fill = (input,value) => fireEvent.change(input,{target:{value}});
const saved = async () => waitFor(() => assert.ok(!document.querySelector('dialog')));
async function test() {
  const file = fs.readdirSync('dist/assets').find(name => /^index-[\w-]+\.js$/.test(name));
  await import(pathToFileURL('dist/assets/'+file).href);
  await screen.findByText(/disponibil doar pe calculatorul Writer/);
  assert.equal(calls,0);
  role = 'writer';
  await click('Actualizează');
  await screen.findByText(/Panoul Șoferi este pregătit/);
  assert.equal(screen.queryByText('Cere încasare'), null);
  assert.equal(commands.length, 0);
  awaiting = false;
  await click('Actualizează');
  await screen.findByText('Cere încasare');
  const initialCalls = calls;
  signal(); signal();
  await waitFor(() => assert.equal(calls, initialCalls+1));
  await click('Cere încasare');
  const modal = dialog();
  fill(modal.getByLabelText('Caută magazine'), 'fabrica sw1a2aa');
  assert.ok(modal.getByLabelText('Vest').disabled && modal.getByLabelText('Est').disabled);
  fireEvent.click(modal.getByText('Magazine cu notificări active (2)'));
  await modal.findByLabelText('Suma pentru Nord');
  fill(modal.getByLabelText('Suma pentru Nord'), '10,07');
  fill(modal.getByLabelText('Notă pentru Nord'), 'Sună');
  fill(modal.getByLabelText('Notă comună (opțională)'), 'Înainte de prânz');
  await click('Verifică selecția');
  await click('Confirmă trimiterea');
  await screen.findByText(/Răspuns pierdut/);
  await click('Confirmă trimiterea');
  await saved();
  assert.deepEqual(commands[0], commands[1]);
  assert.deepEqual(commands[1].stores,[{store_id:'s0',amount_pence:1007,note:'Înainte de prânz\nSună'},{store_id:'s1',amount_pence:null,note:'Înainte de prânz'}]);
  await click('Mesaj nou');
  fill(dialog().getByLabelText('Titlu'), 'Ridică pâine');
  fill(dialog().getByLabelText(/Tip mesaj/), 'purchase');
  for (const name of ['Ion','Mia']) assert.ok(dialog().getByText(name).closest('label').querySelector('input').disabled);
  fireEvent.click(dialog().getByText('Șoferi cu notificări active (2 din 4)'));
  await click('Verifică selecția'); await click('Confirmă trimiterea');
  await saved();
  assert.deepEqual(commands[2].drivers, ['d1','d2']);
  assert.equal(commands[2].schedule, 'shift');
  assert.equal(commands[2].kind, 'purchase');
  await click('De verificat');
  screen.getByText('Verifică declarația în Daily Cash');
  screen.getByText('Primită pe telefon');
  screen.getByText('Rămas de încasat · £40.00');
  const details = within(screen.getByLabelText('Detalii cerere'));
  for (const label of ['Solicitat','£120.00','Încasat','£80.00','Rămas de încasat','£40.00','Sumă parțială']) details.getByText(label);
  await click('Reprogramează');
  await click('Reprogramează cererea', dialog());
  await saved();
  assert.equal(commands[3].amount_pence,4000);
  assert.equal(commands[3].version,3);
  await click('Reguli recurente');
  await click('Suspendă');
  await click('Suspendă regula', dialog());
  await saved();
  assert.equal(commands[4].enabled, false);
  await click('Modifică');
  await click('Vineri', dialog());
  await click('Modifică regula', dialog());
  await saved();
  assert.deepEqual(commands[5].weekdays, [1,5]);
  await click('Active');
  await click('Modifică');
  fill(dialog().getByLabelText('Titlu'), 'Modificat');
  await click('Modifică cererea', dialog());
  await saved();
  assert.equal(commands[6].version, 3);
  assert.equal(commands[6].title, 'Modificat');
  await click('Anulează');
  await click('Anulează cererea', dialog());
  await saved();
  assert.equal(commands[7].action, 'cancel');
  await click('De verificat');
  await click('Închide verificarea');
  await click('Închide verificarea', dialog());
  await saved();
  assert.equal(commands[8].action, 'close');
  await click('Cere încasare');
  fill(dialog().getByLabelText(/Trimitere/), 'weekly');
  await new Promise(resolve => setImmediate(resolve));
  await click('Luni', dialog());
  fireEvent.click(dialog().getByLabelText('Nord'));
  await click('Verifică selecția');
  await click('Confirmă trimiterea');
  await saved();
  assert.equal(commands[9].schedule, 'weekly');
  assert.deepEqual(commands[9].weekdays,[1]);
  assert.equal(screen.getByRole('button',{name:'Reguli recurente'}).getAttribute('aria-pressed'), 'true');
  await click('Mesaj nou');
  fill(dialog().getByLabelText('Titlu'), 'Verificare');
  fireEvent.click(dialog().getByText('Ana'));
  await click('Verifică selecția');
  drivers[0].notifications_active = false;
  signal();
  await waitFor(() => assert.ok(dialog().getByText('Confirmă trimiterea').closest('button').disabled));
  assert.equal(commands.length,10);
  await click('Înapoi', dialog());
  await click('Renunță', dialog());
  fail = true;
  await click('Actualizează');
  await screen.findByText(/Datele afișate pot fi vechi/);
  fail = false;
  fireEvent(window, new window.Event('online'));
  await waitFor(() => assert.ok(!screen.queryByText(/Datele afișate pot fi vechi/)));
  await click('Active');
  const now = new Date();
  const at = now.toISOString();
  const earlier = new Date(now.getTime() - 48 * 3600000).toISOString();
  const notice = {id:'notice', title:'Anunț test', kind:'announcement', driver_id:'d1',
    schedule:'now', status:'open', created_at:earlier, opened_at:at};
  snapshot.tasks.push(notice);
  await click('Actualizează');
  await screen.findByRole('button',{name:/Anunț test/});
  await click(/Anunț test/);
  assert.equal(screen.queryByText('Am înțeles'), null);
  Object.assign(notice, {status:'done', completed_at:at});
  snapshot.tasks.push({...notice,id:'other',driver_id:'d2'},
    {...notice,id:'past',title:'Anunț vechi',completed_at:earlier},
    {...notice,id:'task',kind:'task',title:'Sarcină rezolvată'});
  snapshot.history.push({task_id:'notice',event:'done',at,driver_id:'d1'});
  signal();
  const time = now.toLocaleTimeString('ro-RO',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'});
  const rows = await screen.findAllByRole('button',{name:/Anunț test.*Am înțeles/});
  assert.equal(rows.length,2);
  for (const row of rows) assert.equal(row.querySelector('time').textContent,time);
  assert.equal(rows[0].getAttribute('aria-pressed'),'true');
  assert.equal(screen.queryByText('Anunț vechi'),null);
  assert.equal(screen.queryByText('Sarcină rezolvată'),null);
  const noticeDetails = within(screen.getByLabelText('Detalii cerere'));
  assert.ok(noticeDetails.getByText('Am înțeles',{selector:'dt'}).nextElementSibling.textContent.includes(time));
  assert.ok(noticeDetails.getByText('Am înțeles',{selector:'li b'}));
  assert.equal(noticeDetails.queryByText('Modifică'),null);
  await click('Istoric');
  assert.ok(screen.getByRole('button',{name:/Anunț vechi.*Am înțeles/}));
  assert.ok(screen.getByRole('button',{name:/Sarcină rezolvată.*Finalizată/}));
  console.log('OK: Viewer, Writer, bulk cash, retry, purchases, review, reschedule, recurring rules, edit, cancel, close, reconnect');
}
test().then(() => process.exit(0)).catch(err => {console.error(String(err).slice(0,1200),err.stack?.slice(-400));process.exit(1);});
