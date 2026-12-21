// End-to-end on a disposable GitHub-hosted Windows runner only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawn,execFileSync} from 'node:child_process';
import {generateKeyPairSync,sign} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import ExcelJS from 'exceljs';
import {customerDebtWorkbook} from '../src/utils/customerDebtWorkbook.ts';
import storeLib from '../component-runtime/store.cjs';
const {hash,createStore,verify,compare}=storeLib;
if(process.platform!=='win32'||process.env.GITHUB_ACTIONS!=='true') throw Error('Requires disposable Windows CI.');
const {version,previousFull,mode}=JSON.parse(fs.readFileSync('component-build/release.json'));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'hub-upgrade-'));
const home=path.join(temp,'profile'), target=path.join(temp,'installed');
fs.mkdirSync(home);
const oldName='VR-Hub-Management-Setup-'+previousFull.slice(1)+'.exe';
const exe=path.join(target,'VR - Hub Management.exe');
function install(file) {
  execFileSync(path.resolve(file),['/S','/D='+target],{timeout:180000,stdio:'inherit',windowsVerbatimArguments:true});
  assert.ok(fs.existsSync(exe),'Expected installed Hub executable');
}
async function launch(role,expectedVersion,checkReport,runtime) {
  fs.writeFileSync(path.join(home,'device-state.json'),JSON.stringify({role}));
  const port=19273;
  const proc=spawn(exe,['--user-data-dir='+home,'--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1','--enable-logging'],{stdio:['ignore','pipe','pipe']});
  const ended=new Promise(resolve=>proc.once('exit',resolve));
  let logs='';
  proc.stdout.on('data',b=>{logs=(logs+b).slice(-8000);});
  proc.stderr.on('data',b=>{logs=(logs+b).slice(-8000);});
  let socket;
  try {
    let page;
    for(let i=0;i<180&&!page;i++){
      if(proc.exitCode!==null)throw Error('Hub exited '+proc.exitCode);
      try {page=(await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(p=>p.type==='page' && p.url.startsWith('file:'));} catch {}
      if(!page)await delay(500);
    }
    assert.ok(page,'Hub did not open its page');
    socket=new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((ok,fail)=>{socket.onopen=ok;socket.onerror=fail;});
    let id=0;
    const evaluate=expression=>new Promise((ok,fail)=>{
      const request=++id;
      const timer=setTimeout(()=>fail(Error('Renderer timed out')),20000);
      socket.onmessage=e=>{const r=JSON.parse(e.data);if(r.id!==request)return;clearTimeout(timer);
        if(r.error||r.result?.exceptionDetails)fail(Error(JSON.stringify(r.error||r.result.exceptionDetails)));
        else ok(r.result.result.value);};
      socket.send(JSON.stringify({id:request,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}));
    });
    assert.equal(await evaluate('window.desktopApi.system.getAppVersion()'),expectedVersion);
    assert.equal((await evaluate('window.desktopApi.system.getDeviceRole()')).role,role);
    const rendered=await evaluate("new Promise(r=>{const tick=()=>document.getElementById('root')?.childElementCount?r(true):setTimeout(tick,50);tick()})");
    assert.equal(rendered,true);
    if(runtime){
      // A rendered page alone does not prove that the trial was committed.
      const state=path.join(home,'component-updates',runtime,previousFull.slice(1),'active.json');
      for(let i=0;i<100 && JSON.parse(fs.readFileSync(state)).current!==expectedVersion;i++)await delay(100);
      assert.deepEqual(JSON.parse(fs.readFileSync(state)),{current:expectedVersion});
    }
    if(checkReport){
      await evaluate("location.hash='/facturare/exporturi'");
      assert.equal(await evaluate("new Promise(r=>{const tick=()=>[...document.querySelectorAll('option')].some(o=>o.textContent==='Clienți cu debit')?r(true):setTimeout(tick,50);tick()})"),true);
      const report=await evaluate("window.desktopApi.billing.getCustomerDebt('goodness','2026-09-01','2026-11-30')");
      assert.equal(report.invoices.length,1);
      const book=new ExcelJS.Workbook();
      await book.xlsx.load(await customerDebtWorkbook(report));
      assert.equal(book.worksheets[0].getCell('C7').value,40);
      assert.equal(book.worksheets[1].getCell('G7').value,40);
    }
  } catch(error) { console.error(logs.replace(/https?:\/\/\S+/g,'[url]'));throw error; }
  finally {
    socket?.close();
    if(proc.exitCode===null)execFileSync('taskkill',['/PID',String(proc.pid),'/T','/F'],{stdio:'ignore'});
    await ended;
  }
}
execFileSync('gh',['release','download',previousFull,'--pattern',oldName,'--dir',temp]);
install(path.join(temp,oldName));
await launch('viewer',previousFull.slice(1),false);
const dbPath=path.join(home,'baze de date','bazadedate.db');
assert.ok(fs.existsSync(dbPath));
const db=new DatabaseSync(dbPath);
db.exec(`INSERT INTO clients(id,name) VALUES(991,'Fixture');
INSERT INTO companies(id,client_id,name) VALUES(991,991,'Fixture Company');
INSERT INTO stores(id,company_id,name) VALUES(991,991,'Fixture Store');
INSERT INTO invoices(id,store_id,invoice_number,invoice_date,total_amount,paid_amount,status) VALUES(991,991,'FIX-991','2026-10-01',100,60,'partial');
INSERT INTO invoice_identities(invoice_id,issuer_id,series,sequence_number,reference,issuer_snapshot_json)
SELECT 991,id,'FIX',991,'FIX-991','{}' FROM billing_issuers WHERE code='goodness';
UPDATE normal_billing_visibility_state SET ready=1 WHERE id=1;`);
const checkCreditSwitch = previousFull === 'v0.1.160' && mode === 'installer';
if (checkCreditSwitch) db.exec(`
  UPDATE billing_issuers SET is_active=1,address='Test',company_number='TEST',bank_name_1='Test',
    account_number_1='00000000',sort_code_1='000000',invoice_series='VRTEST',next_invoice_number=77 WHERE code='vatra';
  INSERT INTO companies(id,client_id,name,issuer_id,issuer_assignment_mode,credit_balance)
    SELECT 992,991,'Credit fixture',id,'explicit',10.55 FROM billing_issuers WHERE code='goodness';
  INSERT INTO company_credit_entries(company_id,issuer_id,source_type,original_amount,available_amount)
    SELECT 992,id,'legacy',CASE code WHEN 'goodness' THEN 7.34 ELSE 3.21 END,
    CASE code WHEN 'goodness' THEN 7.34 ELSE 3.21 END FROM billing_issuers;
  INSERT INTO company_issuer_credits(company_id,issuer_id,balance)
    SELECT company_id,issuer_id,available_amount FROM company_credit_entries WHERE company_id=992;
`);
db.close();
if (mode==='components') {
  const base=path.join(target,'resources','hub-base');
  const key=fs.readFileSync(path.join(target,'resources','hub-component-public.pem'));
  const open=()=>createStore(base,path.join(home,'component-updates'),key);
  const previousEnvelope=JSON.parse(fs.readFileSync('component-build/previous-channel.json'));
  const previous=verify(previousEnvelope,key);
  const runtime=previous.runtime;
  const fetchPublished=async file=>{
    const r=await fetch('https://github.com/Winleaks/vr-manager-windows/releases/download/v'+file.origin+'/component-'+file.hash);
    assert.ok(r.ok);return Buffer.from(await r.arrayBuffer());
  };
  // The latest installer can be several versions behind the active channel.
  // Recreate that channel first, then exercise the actual incremental hop.
  const original=open();
  if(compare(previous.version,original.start().manifest.version)>0){
    await original.stage(original.plan(previousEnvelope),fetchPublished,()=>{});
    original.activate(previous.version);
    await launch('viewer',previous.version,false,runtime);
  }
  const store=open();
  assert.equal(store.start().manifest.version,previous.version);
  const update=store.plan(JSON.parse(fs.readFileSync('component-build/assets/component-channel.json')));
  const fingerprint = file => {
    const stat = fs.statSync(file,{bigint:true});
    return [stat.ino,stat.mtimeNs,hash(fs.readFileSync(file))];
  };
  const installed = new Map([exe,dbPath,...store.base.files.map(file=>path.join(base,file.name)),...update.local.values()]
    .map(file=>[file,fingerprint(file)]));
  const unchanged=new Set(previous.files.map(file=>file.hash));
  const changed=update.manifest.files.filter(f=>!unchanged.has(f.hash));
  assert.deepEqual(new Set(fs.readdirSync('component-build/assets')),
    new Set(['component-channel.json',...changed.map(f=>'component-'+f.hash)]),
    'Expected only new component content and the signed manifest');
  const transferredHashes = new Set();
  await store.stage(update,async file=>{
    assert.ok(!update.local.has(file.hash) && !transferredHashes.has(file.hash),'Duplicate component transfer');
    transferredHashes.add(file.hash);
    assert.ok(!unchanged.has(file.hash),'Downloaded an unchanged component');
    assert.equal(file.origin,version);
    return fs.readFileSync(path.join('component-build/assets','component-'+file.hash));
  },()=>{});
  assert.deepEqual(transferredHashes,new Set(update.manifest.files.filter(f=>!update.local.has(f.hash)).map(f=>f.hash)));
  store.activate(version);
  for(const [file,initial] of installed) assert.deepEqual(fingerprint(file),initial,'Original file changed during activation: '+path.basename(file));
  console.log('Verified unchanged source files:',installed.size,'unique downloads:',transferredHashes.size);
  await launch('writer',version,true,runtime);
  await launch('viewer',version,true,runtime);
  for (const [file,initial] of installed) {
    // healthy() removes the previous cache, never the installed base.
    if (file===exe || file.startsWith(base+path.sep)) assert.deepEqual(fingerprint(file),initial,'Installed program file changed after restart');
  }
  const verified=new DatabaseSync(dbPath,{readOnly:true});
  assert.equal(verified.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  const invoice=verified.prepare('SELECT total_amount,paid_amount FROM invoices WHERE id=991').get();
  assert.equal(invoice.total_amount,100);
  assert.equal(invoice.paid_amount,60);
  verified.close();
  console.log('COMPONENT_SMOKE '+JSON.stringify({transferredBytes:update.bytes}));
} else {
install(path.join('release','VR-Hub-Management-Setup-'+version+'.exe'));
await launch('writer',version,true);
await launch('viewer',version,true);

if (checkCreditSwitch) {
  const upgraded = new DatabaseSync(dbPath);
  assert.equal(upgraded.prepare('SELECT code FROM billing_issuers WHERE is_default=1').get().code,'vatra');
  assert.equal(upgraded.prepare('SELECT count(*) AS n FROM issuer_credit_transfers').get().n,1);
  assert.equal(upgraded.prepare("SELECT next_invoice_number AS n FROM billing_issuers WHERE code='vatra'").get().n,77);
  assert.equal(upgraded.prepare("SELECT sum(round(available_amount*100)) AS n FROM company_credit_entries WHERE company_id=992").get().n,1055);
  assert.equal(upgraded.prepare(`SELECT round(b.balance*100) AS n FROM companies c
    JOIN company_issuer_credits b ON b.company_id=c.id AND b.issuer_id=c.issuer_id
    JOIN billing_issuers i ON i.id=c.issuer_id WHERE c.id=992 AND i.code='vatra'`).get().n,1055);
  upgraded.close();
}

// Isolate the test signing identity after testing the exact production installer.
// No alternate key, URL or test code is accepted by the installed application.
const resources=path.join(target,'resources'),base=path.join(resources,'hub-base');
const key=generateKeyPairSync('ed25519');
const seal=data=>{const body=JSON.stringify(data);return {body,signature:sign(null,Buffer.from(body),key.privateKey).toString('base64')};};
fs.writeFileSync(path.join(resources,'hub-component-public.pem'),key.publicKey.export({format:'pem',type:'spki'}));
const manifestPath=path.join(base,'manifest.json');
const baseManifest=JSON.parse(JSON.parse(fs.readFileSync(manifestPath)).body);
fs.writeFileSync(manifestPath,JSON.stringify(seal(baseManifest)));
const nextVersion=version.replace(/\d+$/,n=>String(Number(n)+2));
const next=structuredClone(baseManifest);
next.version=nextVersion;
const style=next.files.find(f=>f.name.endsWith('.css'));
const payload=Buffer.concat([fs.readFileSync(path.join(base,style.name)),Buffer.from('\n/* component upgrade smoke */\n')]);
Object.assign(style,{hash:hash(payload),size:payload.length,origin:nextVersion});
const cache=path.join(home,'component-updates');
const store=createStore(base,cache,key.publicKey);
store.start();
const plan=store.plan(seal(next));
assert.equal(plan.bytes,payload.length);
let transferred=0;
await store.stage(plan,async f=>{assert.equal(f.hash,style.hash);transferred+=payload.length;return payload;},()=>{});
assert.equal(transferred,payload.length);
const staged=path.join(cache,baseManifest.runtime,version,nextVersion);
const stagedMetadata=fs.statSync(path.join(staged,'manifest.json')).size;
const unchanged=next.files.filter(f=>f.hash!==style.hash);
for(const f of unchanged) assert.equal(fs.statSync(path.join(staged,f.name),{bigint:true}).ino,fs.statSync(path.join(base,f.name),{bigint:true}).ino);
store.activate(nextVersion);
await launch('viewer',nextVersion,true);
await launch('writer',nextVersion,true);
console.log('COMPONENT_SMOKE '+JSON.stringify({transferredBytes:transferred,newFileBytes:transferred+stagedMetadata,unchangedFilesReused:unchanged.length,fullInstallerBytes:fs.statSync(path.join('release','VR-Hub-Management-Setup-'+version+'.exe')).size}));

}
