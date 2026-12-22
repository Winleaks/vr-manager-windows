import test from 'node:test';
import Database from 'better-sqlite3';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {isChannelAllowedForRole} from '../device/viewerPolicy.ts';

function load(file: string, mocks: Record<string, unknown>) {
  const source = readFileSync(new URL(file,import.meta.url),'utf8');
  const compiled = ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022
  }}).outputText;
  const api:Record<string,(...args:any[])=>any> = {};
  runInNewContext(compiled,{exports:api,require:(name:string)=>{
    if (!Object.hasOwn(mocks,name)) throw new Error('Missing mock for '+name);
    return mocks[name];
  }});
  return api;
}

test('IPC rejects stale writers, changed databases and destroyed senders after maintenance',async()=>{
  for (const mode of ['viewer','replaced','destroyed','ok']) {
    let role = 'writer', destroyed = false, calls = 0;
    let invoke: (event:unknown)=>Promise<void>;
    const database = {
      db:{open:true},
      waitForDatabaseReady:async()=>{
        if(mode==='viewer') role='viewer';
        if(mode==='replaced') database.db={open:true};
        if(mode==='destroyed') destroyed=true;
      }
    };
    const handlers = load('../ipc/trustedHandler.ts',{
      '../database/db':database,'../performance':{profiling:false},
      '../device/deviceRole':{getDeviceRole:()=>role},
      '../device/viewerPolicy':{isChannelAllowedForRole},
      electron:{ipcMain:{handle:(_:string,fn:typeof invoke)=>{invoke=fn;}}},
    });
    const sender={id:1,mainFrame:{},once:()=>{},isDestroyed:()=>destroyed};
    handlers.trustIpcSender(sender);
    handlers.handleTrustedIpc('add-production',()=>{calls++});
    const result=invoke!({sender,senderFrame:sender.mainFrame});
    if(mode==='ok') await result;
    else await assert.rejects(result,/Rolul|schimbat|respinsă/);
    assert.equal(calls,mode==='ok'?1:0);
  }
});

test('billing status response cannot write settings or errors after role or connection changes',async()=>{
  for (const mode of ['viewer','replaced','rejected','ok']) {
    let role='writer',requests=0,writes=0;
    const db={open:true,prepare:()=>({get:()=>undefined,run:()=>{writes++}})};
    const database={db,waitForDatabaseReady:async()=>{}};
    const publisher=load('../integrations/billingPublisher.ts',{
      '../database/db':database,'../device/deviceRole':{getDeviceRole:()=>role},
      '../protectedRegistry/service':{ensureNormalBillingVisibility:async()=>{}},
      '../database/financialPublicationState':{financialPublicationQueue:()=>[{rateLimitUntil:0,retry_at:0}]},'../database/legacyEntityRepair':{},'../database/normalBillingVisibility':{},'../database/billingPublication':{},
      './vrBakerIntegration':{createVrBakerClient:()=>({request:async()=>{
        requests++;
        if(mode==='viewer') role='viewer';
        if(mode==='replaced'||mode==='rejected') database.db={...db};
        if(mode==='rejected') throw Error('test');
        return {sync_enabled:false,drive_folder_id:'test_drive_folder'};
      }})}
    });
    await publisher.publishBilling();
    assert.equal(requests,1);
    assert.equal(writes,mode==='ok'?1:0,mode);
  }
});

test('catalog import only commits on the original open Writer connection', async () => {
  for (const mode of ['viewer', 'closed', 'replaced', 'ok']) {
    let role = 'writer', writes = 0;
    const connection = { open: true, transaction: (work: () => unknown) => work };
    const database = { db: connection };
    const integration = load('../integrations/vrBakerIntegration.ts', {
      '../database/db': database, '../device/deviceRole': { getDeviceRole: () => role },
      '../database/repositories/billingRepo': { syncProductsFromVrBaker: () => writes++ },
      '../database/repositories/finishedProductRepo': { finishedProductRepo: { syncFromVrBaker: () => writes++ } },
      './vrBakerCredentials': { getVrBakerApiToken: () => 'test' },
      './vrBakerApiClient': { VrBakerApiClient: class {
        async fetchProducts() {
          if (mode === 'viewer') role = 'viewer';
          if (mode === 'closed') connection.open = false;
          if (mode === 'replaced') database.db = { ...connection };
          return [];
        }
      } },
      electron: {}, 'node:path': {}, 'node:crypto': {}, './billingPublisher': {}, './entityRepairCoordinator': {},
    });
    if (mode === 'ok') await integration.syncVrBakerCatalog();
    else await assert.rejects(integration.syncVrBakerCatalog(), /rolul/);
    assert.equal(writes, mode === 'ok' ? 2 : 0);
  }
});

test('a correction arriving after the cash sync snapshot is sent once and only confirmed after processing', async () => {
  for (const mode of ['ok', 'pending', 'offline', 'ack-lost', 'viewer', 'replaced']) {
    const db = new Database(':memory:');
    try {
      db.exec(`CREATE TABLE driver_cash_reviews(operation_id TEXT,decision TEXT);
        CREATE TABLE driver_cash_delivery_retries(operation_id TEXT);
        CREATE TABLE driver_cash_receipts(root_id TEXT,company_id INTEGER,revision INTEGER,latest_operation_id TEXT);
        INSERT INTO driver_cash_receipts VALUES('receipt',1,1,'first');
        CREATE TABLE driver_cash_operations(operation_id TEXT PRIMARY KEY,state TEXT);
        CREATE TABLE driver_cash_office_outbox(root_id TEXT PRIMARY KEY, operation_id TEXT,payload TEXT,state TEXT DEFAULT 'PENDING');
        CREATE TABLE companies(id INTEGER); INSERT INTO companies VALUES(1);
        CREATE TABLE billing_publication_identity(id INTEGER,source_id TEXT); INSERT INTO billing_publication_identity VALUES(1,'test');
        CREATE TABLE app_settings(key TEXT,value TEXT);`);
      let writer = true, sent = 0, reads = 0;
      const snapshot = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
      const database = { db, waitForDatabaseReady: async () => {} };
      const api = load('../integrations/driverCashSync.ts', {
        '../../src/shared/driverCashRevision.ts':{},'../database/driverCashReview':{},
        './driverCashQueue':{setDriverCashPriority:()=>{},validateCashPage:()=>({through:0,items:[],has_more:false})},
        '../database/driverCashQueue':{},'../database/driverCash':{validateDriverCashCommand:(input:unknown)=>input},'../database/entitySync':{},
        './driverCashRecovery':{recoverDriverCashRouting:async()=>{}},'../database/repositories/billingRepo':{},
        '../database/db': database, '../device/deviceRole': { getDeviceRole: () => writer ? 'writer' : 'viewer' },
        '../database/normalBillingVisibility': { normalBillingReadDatabase: () => db },
        '../protectedRegistry/service': { ensureNormalBillingVisibility: async () => {} },
        './driverCashProcessor': { processDriverCashBatch: async () => {} }, './billingPublisher': {},
        'node:crypto': { randomUUID: () => 'correction' },
        './vrBakerIntegration': { createVrBakerClient: () => ({ request: async (action: string) => {
          if (action === 'driver.cash.correct') {
            sent++;
            if (mode === 'offline') throw Error('network');
            if (mode === 'ok' || mode === 'ack-lost') {
              db.exec("INSERT INTO driver_cash_operations VALUES('correction','PROCESSED');DELETE FROM driver_cash_office_outbox");
            }
          } else if (++reads === 1) {
            snapshot.resolve();
            await release.promise;
          } else if (mode === 'ack-lost') {
            throw Error('lost confirmation');
          }
          return [];
        } }) },
      });
      const background = api.syncDriverCash();
      await snapshot.promise;
      const correction = api.correctHubDriverCash('receipt', 3, 1);
      if (mode === 'viewer') writer = false;
      if (mode === 'replaced') database.db = {open:true} as any;
      release.resolve();
      if (mode === 'ok' || mode === 'ack-lost') assert.equal(await correction, true);
      else await assert.rejects(correction, mode === 'pending' || mode === 'offline' ? /așteptare/ : /Reverifică/);
      if (mode==='offline'||mode==='ack-lost') await assert.rejects(background);
      else await background;
      assert.equal(sent, mode === 'viewer' || mode === 'replaced' ? 0 : 1);
      if (mode === 'offline') assert.equal(db.prepare('SELECT count(*) FROM driver_cash_office_outbox').pluck().get(), 1);
    } finally { db.close(); }
  }
});

test('sync overview retains independent errors, pending states and role boundaries', async () => {
  const handlers = new Map<string, (event:unknown) => Promise<any>>();
  const database = { db: {open:true} };
  let release!:()=>void, verifications=0;
  const signals:string[]=[];
  const sender={send:(name:string)=>signals.push(name),isDestroyed:()=>false};
  let role = 'writer', visibility = true, documentFailure = false, queueReads = 0;
  const imports: Record<string,unknown> = {
    '../database/db': database,
    '../database/normalBillingVisibility': {normalBillingVisibilityReady:()=>visibility},
    '../device/deviceRole': {getDeviceRole:()=>role},
    './trustedHandler': {handleTrustedIpc:(name:string, handler:()=>Promise<any>)=>handlers.set(name,handler)},
    '../protectedRegistry/service': {
      ensureNormalBillingVisibility:async()=>{
        verifications++;
        await new Promise<void>(resolve=>{release=resolve;});
        if(!visibility) throw Error('offline');
      },
      hasPendingProtectedFinancialPublication:()=>true, isProtectedBillingPublishing:()=>true,
    },
    '../integrations/billingPublisher': {isBillingPublishing:()=>false},
    '../database/financialPublicationState': {financialPublicationQueue:()=>{
      queueReads++;
      return [{name:'A',state:'association_required',reason:'private'},{name:'B',state:'temporary_error'}];
    }},
    '../integrations/documentSync': {getDocumentSyncStatus:()=>{
      if(documentFailure) throw Error('offline');
      return {verificationPending:!visibility,canRetry:role==='writer'};
    }},
  };
  const code = ts.transpileModule(readFileSync(new URL('../ipc/billingHandlers.ts',import.meta.url),'utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const api:any = {};
  runInNewContext(code,{exports:api,require:(name:string)=>imports[name]??{}});
  api.registerBillingHandlers();
  const read=()=>handlers.get('billing:syncOverview')!({sender});
  assert.equal(isChannelAllowedForRole('viewer','billing:syncOverview'),true);
  for(const channel of ['billing:publishNow','system:retryDocumentSync']) assert.equal(isChannelAllowedForRole('viewer',channel),false);
  const first=await read();
  assert.deepEqual({...first.financial},{writer:true,publishing:true,pending:3,blocked:['A'],temporary:true});
  assert.equal(first.documents.verificationPending,false);
  visibility=false;
  const unverified=await read();
  assert.equal(unverified.financial,null);
  assert.equal(unverified.documents.verificationPending,true);
  assert.equal(queueReads,1);
  await read();
  assert.equal(verifications,1,'slow Drive verification is shared across polls');
  const finish=async()=>{release(); await new Promise(resolve=>setImmediate(resolve));};
  await finish();
  assert.equal(signals.length,0,'offline verification must not trigger a retry loop');
  await read();
  assert.equal(verifications,2);
  visibility=true;
  await finish();
  assert.deepEqual(signals,['billing-visibility-ready']);
  documentFailure=true;
  const partial=await read();
  assert.equal(partial.financial.pending,3);
  assert.equal(partial.documents,null);
  for(const mode of ['replace','demote']){
    visibility=false;
    role='writer';
    assert.equal((await read()).financial,null);
    if(mode==='replace') database.db={open:true};
    else role='viewer';
    visibility=true;
    await finish();
    assert.equal(signals.length,1,mode);
  }
  assert.equal(verifications,4);
  visibility=false;
  documentFailure=false;
  assert.equal((await read()).financial,null);
  assert.equal(verifications,4,'Viewer cannot start Drive verification');
  assert.equal(queueReads,2);
  visibility=true;
  assert.equal((await read()).financial.writer,false);
});

test('background product sync shares requests, skips unchanged writes and retries after failure', async () => {
  assert.equal(isChannelAllowedForRole('viewer','refresh-product-catalog'),false);
  let role='viewer', requests=0, offline=false, failWrite=false;
  const writes:boolean[]=[];
  const database={db:{open:true,transaction:(work:()=>unknown)=>work}};
  const integration=load('../integrations/vrBakerIntegration.ts',{
    '../database/db':database,'../device/deviceRole':{getDeviceRole:()=>role},
    '../database/repositories/billingRepo':{syncProductsFromVrBaker:(_:unknown,auto:boolean)=>{
      if(failWrite)throw Error('rollback');
      writes.push(auto);
    }},
    '../database/repositories/finishedProductRepo':{finishedProductRepo:{syncFromVrBaker:()=>({})}},
    './vrBakerCredentials':{getVrBakerApiToken:()=>'test'},
    './vrBakerApiClient':{VrBakerApiClient:class {
      async fetchProducts(){requests++;if(offline)throw Error('offline');return [{id:'a'}];}
    }},
    electron:{},'node:path':{},'node:crypto':{},'./billingPublisher':{},'./entityRepairCoordinator':{},
  });
  const refresh=()=>integration.syncVrBakerCatalog(true);
  await assert.rejects(refresh(),/rolul/);
  assert.equal(requests,0);
  role='writer';
  offline=true;
  await assert.rejects(refresh(),/offline/);
  offline=false;
  failWrite=true;
  await assert.rejects(refresh(),/rollback/);
  failWrite=false;
  await Promise.all([refresh(),refresh()]);
  assert.equal(requests,3);
  assert.deepEqual(writes,[true]);
  assert.equal(await refresh(),null);
  assert.deepEqual(writes,[true]);
  await Promise.all([refresh(),integration.syncVrBakerCatalog()]);
  assert.deepEqual(writes,[true,false]);
  database.db={...database.db};
  await refresh();
  assert.deepEqual(writes,[true,false,true]);
});
