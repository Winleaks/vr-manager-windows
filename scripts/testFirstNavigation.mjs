// Run against a local Vite build. Synthetic IPC only, all browser requests intercepted.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import ExcelJS from 'exceljs';
const {chromium}=createRequire(import.meta.url)(process.env.VR_HUB_PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.VR_HUB_BROWSER_EXECUTABLE});
try {
 const page=await browser.newPage({timezoneId:'Europe/London'});
 const errors=[],files=[];
 page.setDefaultTimeout(5000);
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!=='http://127.0.0.1:5178')return route.abort();
  files.push(url.pathname);
  return route.fulfill({path:path.join('dist',url.pathname)});
 });
 await page.addInitScript(()=>{
  const calls=window.calls=[];
  const method=(name,value)=>async()=>{calls.push(name);return value};
  const subscribe=()=>()=>{};
  window.saved=[];
  const row={companyId:1,reference:'TEST',customer:'Test',store:'Test',issued:'2026-01-01',gross:100,vat:20,net:80,outstanding:40};
  window.desktopApi={
   system:{saveFile:async({buffer})=>{window.saved.push(Array.from(buffer));return {success:true,filePath:'mock.xlsx'};},
    onDatabaseReplicaUpdated:subscribe,onBackupCompleted:subscribe,onUpdateStateChanged:subscribe,
    getDeviceRole:method('role',{role:'viewer'}),getAppVersion:method('version','0.1.168'),getLastBackupTime:method('backup'),
    getSyncStatus:method('sync'),getUpdateState:method('update'),rendererReady:method('ready')},
   billing:{onVisibilityReady:subscribe,getSyncOverview:method('overview',{financial:{writer:false,pending:0},documents:{pending:0}}),
    getSalesDayBook:method('sales',{issuerName:'Test',periodEnd:'2026-01-31',rows:[row]}),
    getCustomerDebt:method('debt',{issuerName:'Test',from:'2026-01-01',to:'2026-01-31',balanceDate:'2026-01-31',invoices:[row]}),
    getIssuers:method('issuers',[]),getStats:method('stats',{totalInvoiced:0,totalPaid:0,totalUnpaid:0,totalCredited:0})},
   productions:{getDashboardSummary:method('summary',{totalRawMaterials:0,alerts:0,productionsToday:0,alertItems:[]})},
   drivers:{getAll:method('drivers',[{id:1,name:'Active',is_active:1},{id:2,name:'Inactive',is_active:0}])},
   employees:{getAll:method('employees',[])},finishedProducts:{getAll:method('products',[])},
   dailyCash:{getActiveDay:method('day',null),onDayRolledOver:callback=>{window.roll=callback;return ()=>{window.roll=null;};},onDayRolloverError:subscribe,
    getTransactionsByDateRange:async(from)=>{calls.push('transactions');window.from=from;return [];},getDailyReport:method('dailyReport',null)}
  };
 });
 await page.goto('http://127.0.0.1:5178/index.html');
 await page.waitForFunction(()=>window.calls.includes('ready'));
 await page.evaluate(()=>new Promise(resolve=>requestIdleCallback(()=>requestIdleCallback(()=>setTimeout(resolve,150)))));
 const before=files.length;
 assert.equal(files.filter(f=>/\/(DailyCash|Billing)Layout-/.test(f)).length,2);
 assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>!['overview','sync','backup','version','role','update','ready'].includes(c))),[]);
 await page.evaluate(()=>{const Native=Date;window.Date=class extends Native{
  constructor(...args){if(args.length)super(...args);else super(window.clockTime || '2030-07-02T23:15:00Z');}
 };});
 console.log('Hub',files.filter(f=>f.includes('Layout-')),await page.evaluate(()=>window.calls));
 for(const [link,title] of [['Facturare','Dashboard Facturare'],['Daily Cash','Daily Cash Dashboard'],['Stocuri / Producție','Dashboard & Rapoarte'],['Setări & Backup','Hub Setări']]){
  for(let n=0;n<2;n++){
   const result=await page.evaluate(async({link,title})=>{
    const start=performance.now(),since=window.calls.length;
    const go=(el,heading)=>new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{watch.disconnect();reject(Error('Missing '+heading));},5000);
      const watch=new MutationObserver(()=>{
       if(document.querySelector('h1')?.textContent.trim()===heading){clearTimeout(timer);watch.disconnect();resolve();}
      });
      watch.observe(document.body,{childList:true,subtree:true,characterData:true});
      el.click();
    });
    await go([...document.querySelectorAll('[role=link]')].find(a=>a.textContent.includes(link)),title);
    const elapsed=performance.now()-start;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const calls=window.calls.slice(since);
    if(link==='Daily Cash' && !document.querySelector('select[aria-label="Șofer"] option[value="2"]'))throw Error('Inactive driver missing from historical report');
    await go([...document.querySelectorAll('a,button')].find(a=>a.textContent.includes('Înapoi la Hub')),'VR - Hub Management');
    await new Promise(r=>requestAnimationFrame(r));
    return {ms:Math.round(elapsed*10)/10,calls};
   },{link,title});
   if(link==='Daily Cash'){
    assert.deepEqual(result.calls.sort(),['day','drivers','role','transactions','dailyReport'].sort());
    assert.equal(await page.evaluate(()=>window.from),'2030-07-03');
   }
   if(link==='Facturare')assert.deepEqual(result.calls.sort(),['issuers','stats']);
   console.log(link,n+1,result.ms,result.calls.join(','));
  }
 }
 console.log('Scripts loaded during navigation',files.slice(before).filter(f=>f.endsWith('.js')));
 assert.deepEqual(files.slice(before).filter(f=>f.endsWith('.js')),[]);
 // Visit a client twice and exercise all profile tabs with an updated invoice.
 await page.evaluate(()=>{
  const company={id:1,name:'Test Company'};
  const stores=[{id:1,name:'Test Store'}];
  let visit=0;
  window.calls=[];
  window.desktopApi.billing.getAllCompaniesAndStores=async()=>{window.calls.push('list');return [{...company,stores}];};
  window.desktopApi.billing.getCompanyProfile=async id=>{
   window.calls.push('profile:'+id);
   visit++;
   const invoices=Array.from({length:501},(_,index)=>({
    id:index+1,invoice_number:'VISIT-'+visit+'-'+index,invoice_date:'2026-01-01',store_id:1,store_name:'Test Store',
    status:index?'paid':'unpaid',total_amount:10,paid_amount:index?10:0,outstanding:index?0:10
   }));
   const payments=invoices.slice(1).map(inv=>({id:inv.id,payment_date:'2026-01-02',amount:10,method:'cash',invoice_number:inv.invoice_number}));
   return {company,stores,invoices,payments,issuers:[],issuerCredits:[]};
  };
  location.hash='/facturare/clienti';
 });
 const card=page.getByRole('heading',{name:'Test Company',level:3});
 for(let visit=1;visit<=2;visit++){
  await card.waitFor();
  const ms=await card.evaluate(async el=>{
   const start=performance.now();
   el.click();
   while(!document.querySelector('tbody tr') && performance.now()-start<4000)await new Promise(requestAnimationFrame);
   return Math.round(performance.now()-start);
  });
  await page.getByText('#VISIT-'+visit+'-0',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Încasează această factură'}).isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:'Înregistrează Încasare Plată'}).isDisabled(),true);
  console.log('Client visit',visit,ms,'ms to first invoice row (mock IPC)');
  for(const [name,count] of [['Toate Facturile',501],['Istoric Încasări',500],['Magazine Arondate',0],['Registru Credit',0],['Facturi Restante',1]]){
   await page.getByRole('button',{name:new RegExp(name)}).click();
   if(count)assert.equal(await page.locator('tbody tr').count(),count);
  }
  await page.getByText('Înapoi la lista de clienți').click();
 }
 await card.waitFor();
 assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c!=='role')),['list','profile:1','profile:1']);
 await page.evaluate(()=>{
  const api=window.desktopApi;
  const read=api.billing.getCompanyProfile;
  api.billing.getCompanyProfile=id=>{
   window.slowReads=(window.slowReads||0)+1;
   api.billing.getCompanyProfile=read;
   return new Promise(resolve=>{window.finishProfile=()=>resolve({company:{id,name:'Stale Company'},stores:[],invoices:[],payments:[]});});
  };
 });
 await card.click();
 await page.getByRole('heading',{level:1,name:'Test Company'}).waitFor();
 assert.equal(await page.getByRole('button',{name:/Înregistrează Încasare/}).count(),0);
 await page.getByText('Înapoi la lista de clienți').click();
 await card.click();
 await page.getByText('#VISIT-3-0',{exact:true}).waitFor();
 await page.evaluate(async()=>{
  window.finishProfile();
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 });
 assert.equal(await page.evaluate(()=>window.slowReads),1);
 assert.equal(await page.getByText('#VISIT-3-0',{exact:true}).count(),1);
 await page.getByText('Înapoi la lista de clienți').click();
 console.log('PASS immediate client header, back during load and ignored stale response');
 await page.evaluate(()=>{
  const api=window.desktopApi;
  const payment={id:7,company_id:1,company_name:'Test Company',issuer_id:1,invoice_number:'CARD-7',
   payment_date:'2026-09-22',amount:25.75,method:'card',bank_name:null,edit_revision:15};
  api.system.getDeviceRole=async()=>({role:'writer'});
  api.billing.getPaymentReport=async()=>[payment,{...payment,id:8,method:'card',bank_name:'HSBC'},
   {...payment,id:9,method:'cash'},{...payment,id:10,method:'transfer',bank_name:'Virgin'}];
  api.billing.getCompanyProfile=async()=>({company:{id:1,name:'Test Company'},stores:[],invoices:[],payments:[payment],issuers:[]});
  api.billing.updatePayment=async input=>{window.correction=input;return {allocations:[]};};
  location.hash='/facturare/plati';
 });
 await page.locator('tbody tr').first().waitFor();
 assert.deepEqual(await page.locator('tbody tr td:nth-child(5)').allTextContents(),['Card','Card · HSBC','Cash','Virgin']);
 await page.evaluate(()=>location.hash='/facturare/clienti');
 await card.click();
 await page.getByRole('button',{name:/Istoric Încasări/}).click();
 await page.getByTitle('Modifică încasarea',{exact:true}).click();
 const correction=page.getByRole('dialog',{name:'Modifică încasarea'});
 const bank=correction.getByLabel('Banca');
 assert.equal(await bank.inputValue(),'');
 await correction.getByRole('button',{name:'Transfer',exact:true}).click();
 assert.equal(await bank.evaluate(el=>el.validity.valueMissing),true);
 await correction.getByRole('button',{name:'Card',exact:true}).click();
 await correction.getByLabel('Data plății').fill('2026-09-23');
 await correction.getByLabel('Motivul modificării').fill('Test date');
 await correction.getByRole('button',{name:'Salvează modificarea'}).click();
 await correction.waitFor({state:'hidden'});
 const updated=await page.evaluate(()=>window.correction);
 assert.equal(updated.bankName,undefined);
 assert.equal(updated.method,'card');
 assert.equal(updated.expectedRevision,15);
 assert.equal(updated.paymentDate,'2026-09-23');
 assert.equal(updated.amount,25.75);
 console.log('PASS payment history methods and date-only card correction without adding a bank');
 // Hold the profile read after commit. The previous balance must not be actionable.
 const backToList=page.getByText('Înapoi la lista de clienți');
 await backToList.click();
 await card.waitFor();
 await page.evaluate(()=>{
  const api=window.desktopApi.billing,company={id:1,name:'Test Company',issuer_id:1};
  window.receipts=[];
  let paid=0;
  api.getAllCompaniesAndStores=async()=>{
   if(window.failListOnce){window.failListOnce=false;throw Error('List read failed');}
   return [{...company,stores:[],unpaidTotal:50-paid,unpaidInvoicesCount:paid<50?1:0}];
  };
  api.getCompanyProfile=async()=>{
   if(window.holdBalance)await new Promise(resolve=>{window.releaseBalance=resolve;});
   if(window.failBalance)throw Error('Balance read failed');
   return {company,stores:[],payments:[],issuers:[{id:1,legal_name:'Test issuer',is_active:1}],
    invoices:[{id:3,invoice_number:'BAL-3',invoice_date:'2030-06-01',issuer_id:1,total_amount:50,paid_amount:paid,
      outstanding:50-paid,cashPaid:paid,status:paid===50?'paid':'partial'}]};
  };
  api.recordCompanyPayment=async input=>{window.receipts.push(input);paid+=input.amount;};
 });
 await card.click();
 await page.getByRole('button',{name:/Facturi Restante/}).click();
 const takePayment=page.getByRole('button',{name:'Încasează această factură'});
 await takePayment.click();
 await page.getByPlaceholder('0.00').fill('12.25');
 await page.evaluate(()=>window.holdBalance=true);
 const confirm=page.getByRole('button',{name:'Confirmă Încasarea'});
 await confirm.evaluate(el=>{el.click();el.click();});
 await page.waitForFunction(()=>!!window.releaseBalance);
 assert.equal(await takePayment.count(),0);
 const receipts=await page.evaluate(()=>window.receipts);
 assert.equal(receipts.length,1);
 assert.equal(receipts[0].amount,12.25);
 assert.equal(receipts[0].invoiceId,3);
 assert.equal(receipts[0].paymentDate,'2030-07-03');
 await page.evaluate(()=>{window.holdBalance=false;window.releaseBalance();});
 const balance=page.getByText('Restanță Totală Curentă').locator('..');
 await balance.getByText('£37.75',{exact:true}).waitFor();
 await backToList.click();
 await page.getByText(/neachitate .*37.75/).waitFor();
 await card.click();
 await takePayment.click();
 assert.equal(await page.getByPlaceholder('0.00').inputValue(),'37.75');
 await page.evaluate(()=>{window.failBalance=true;window.failListOnce=true;});
 await confirm.click();
 await page.getByText(/Operațiunea a fost salvată. Redeschide fișa/).waitFor();
 await page.getByText(/List read failed/).waitFor();
 assert.equal(await page.getByText('Nicio companie găsită').count(),0);
 await page.getByRole('button',{name:'Reîncarcă lista și soldurile'}).click();
 await page.getByText('Fără restanțe',{exact:true}).waitFor();
 await page.evaluate(()=>window.failBalance=false);
 await card.click();
 await balance.getByText('£0.00',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.receipts.length),2);
 console.log('PASS committed balances, duplicate click lock, list refresh and failed post-payment read');
 await page.evaluate(()=>location.hash='/facturare/exporturi');
 await page.getByText('Exportă în Excel').waitFor();
 assert.equal(files.some(f=>/excel|workbook|pdf-/i.test(f)),false);
 await page.getByLabel('Firma emitentă').selectOption('goodness');
 await page.getByLabel('De la').fill('2026-01-01');
 await page.getByLabel('Până la').fill('2026-01-31');
 for(const [kind,cell,value] of [['sales','E8',100],['debt','C7',40]]){
  await page.getByLabel('Tip de export').selectOption(kind);
  await page.getByText('Exportă în Excel').click();
  await page.getByText('Fișier salvat în mock.xlsx').waitFor();
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(Buffer.from(await page.evaluate(()=>window.saved.shift())));
  assert.equal(book.worksheets[0].getCell(cell).value,value);
 }
 assert.equal(files.filter(f=>f.includes('exceljs.bare')).length,1);
 // No speculative reads for drafts or catalogues. Use real routes with mock IPC.
 await page.evaluate(()=>{
  const api=window.desktopApi;
  window.calls=[];window.writes=[];
  api.system.getDeviceRole=async()=>({role:window.writer?'writer':'viewer'});
  api.billing.getCreditNotes=async()=>[];
  api.billing.getCreditNoteDraft=async()=>{window.calls.push('draft');return [];};
  api.productions.getAll=async()=>[];
  api.productions.pastryReport=async day=>({online:true,writer:window.writer,updated:new Date().toISOString(),
   report:{day,activeDay:day,products:[],lots:[],totals:[],pending:[],journal:[]}});
  api.productions.add=async(...args)=>window.writes.push(args);
  api.dailyCash.getActiveDay=async()=>({id:9,date:'2030-07-03',opening_balance:50,current_balance:50});
  api.dailyCash.addTransaction=async row=>window.writes.push(row);
  api.finishedProducts.getAll=async()=>{
   window.calls.push('products');
   if(window.fail)throw Error('offline');
   return [{name:'Test bun',id:7,is_active:1,production_unit:'piece',standard_price:3,current_stock:10},
    {name:'Disabled',id:8,is_active:0,production_unit:'piece'}];
  };
  api.employees.getAll=async()=>{window.calls.push('employees');return [{id:4,name:'Test employee',is_active:1}];};
  location.hash='/facturare/credit-notes?invoice=1';
 });
 await page.getByRole('heading',{name:'Credit Notes',exact:true}).waitFor();
 await page.evaluate(()=>location.hash='/stoc/productie');
 await page.getByText('Nicio producție pentru această zi.').waitFor();
 assert.deepEqual(await page.evaluate(()=>window.calls),[]);
 await page.evaluate(()=>{window.writer=true;location.hash='/facturare/credit-notes';});
 const create=page.getByRole('button',{name:'Creează Credit Note'});
 await create.waitFor();
 assert.deepEqual(await page.evaluate(()=>window.calls),[]);
 await create.click();
 await page.getByText(/Nu există facturi eligibile/).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.calls),['draft']);
 await page.evaluate(()=>{window.fail=true;location.hash='/stoc/productie';});
 const add=page.getByRole('button',{name:'Înregistrează producție'});
 await add.click();
 const dialog=page.getByRole('dialog');
 await dialog.getByRole('alert').waitFor();
 assert.equal(await dialog.locator('form').count(),0);
 await page.evaluate(()=>window.fail=false);
 await dialog.getByText('Reîncearcă').click();
 await dialog.locator('select').selectOption('7');
 await dialog.getByRole('button',{name:'Înregistrează',exact:true}).click();
 await dialog.waitFor({state:'hidden'});
 assert.equal(await page.evaluate(()=>window.writes[0][0]),7);
 assert.deepEqual(await page.evaluate(()=>window.calls),['draft','products','products']);
 await page.evaluate(()=>{window.calls=[];location.hash='/daily-cash/vanzari';});
 const sale=page.getByRole('button',{name:'Adaugă',exact:true});
 await sale.waitFor();
 assert.deepEqual(await page.evaluate(()=>window.calls),[]);
 await sale.click();
 const product=page.locator('select').filter({hasText:'Alege Produs'});
 await product.selectOption('7');
 assert.equal(await product.locator('option[value="8"]').count(),0);
 await page.locator('select').filter({hasText:'Test employee'}).selectOption('4');
 const line=page.getByText('2. Adaugă Produs pe Bon').locator('..');
 await line.locator('input').first().fill('2');
 await line.locator('button').click();
 await page.getByText('Încasează (Cash)').click();
 await page.getByText('Încasează (Cash)').waitFor({state:'hidden'});
 const writes=await page.evaluate(()=>window.writes);
 assert.equal(writes.length,2);
 assert.equal(writes[1].amount,6);
 assert.equal(writes[1].reference_id,4);
 assert.deepEqual(writes[1].items,[{finished_product_id:7,quantity:2,unit_price:3}]);
 assert.deepEqual(await page.evaluate(()=>window.calls),['products','employees']);
 await sale.click();
 await product.waitFor();
 assert.deepEqual(await page.evaluate(()=>window.calls),['products','employees','products','employees']);
 // Draft ids can become inactive while the sale is closed.
 await product.selectOption('7');
 await page.locator('select').filter({hasText:'Test employee'}).selectOption('4');
 await line.locator('input').first().fill('1');
 await line.locator('button').click();
 const closeSale=page.getByRole('button',{name:'×',exact:true});
 await closeSale.click();
 await page.evaluate(()=>{
  window.desktopApi.employees.getAll=async()=>[];
  window.desktopApi.finishedProducts.getAll=async()=>[];
 });
 await sale.click();
 await product.waitFor();
 await page.getByText('Încasează (Cash)').click();
 assert.equal(await page.evaluate(()=>window.writes.length),2);
 await page.getByRole('alert').filter({hasText:'disponibil'}).waitFor();
 await closeSale.click();
 // Out-of-order responses cannot replace a newer catalog.
 await page.evaluate(()=>{
  window.desktopApi.finishedProducts.getAll=()=>new Promise(resolve=>{window.resolveOld=resolve;});
 });
 await sale.click();
 await page.getByText('Se încarcă produsele și angajații…').waitFor();
 await closeSale.click();
 await page.evaluate(()=>{
  window.desktopApi.finishedProducts.getAll=async()=>[{id:7,name:'Fresh',is_active:1}];
 });
 await sale.click();
 await product.waitFor();
 await page.evaluate(async()=>{
  window.resolveOld([]);
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 });
 assert.match(await product.innerText(),/Fresh/);
 await page.getByText('Încasează (Cash)').click();
 await page.getByRole('alert').filter({hasText:'Angajatul'}).waitFor();
 assert.equal(await page.evaluate(()=>window.writes.length),2);
 const employee=page.locator('select').filter({hasText:'Angajat indisponibil'});
 assert.equal(await employee.inputValue(),'4');
 await employee.selectOption('');
 const pay=page.locator('button').filter({hasText:/Încasează|Se înregistrează/});
 await page.evaluate(()=>{
  window.desktopApi.dailyCash.addTransaction=async row=>{
   window.writes.push(row);
   await new Promise(resolve=>{window.finishSale=resolve;});
  };
 });
 await pay.evaluate(button=>{button.click();button.click();});
 await page.waitForFunction(()=>!!window.finishSale);
 assert.equal(await pay.isDisabled(),true);
 // A failed balance read after commit must not leave the same sale ready for retry.
 await page.evaluate(()=>{
  const cash=window.desktopApi.dailyCash;
  const read=cash.getActiveDay;
  cash.getActiveDay=async()=>{cash.getActiveDay=read;throw Error('read failed after commit');};
  window.finishSale();
 });
 await page.getByText(/Operațiunea a fost salvată. Redeschide Casa/).waitFor();
 await sale.waitFor({state:'hidden'});
 await pay.waitFor({state:'hidden'});
 const corrected=await page.evaluate(()=>window.writes);
 assert.equal(corrected.length,3);
 assert.equal(corrected[2].reference_id,null);
 assert.deepEqual(corrected[2].items,[{finished_product_id:7,quantity:1,unit_price:3}]);
 console.log('PASS stale catalogs, corrected sale and duplicate submit lock');
 console.log('PASS Viewer, deferred credit drafts, production retry, sale payload and fresh stock on reopen');
 // Local midnight during British summer time precedes UTC midnight.
 await page.evaluate(()=>{window.clockTime='2030-07-03T23:10:00Z';window.roll();});
 await page.waitForFunction(()=>window.from==='2030-07-04');
 await sale.waitFor();
 assert.equal(await page.evaluate(()=>window.writes.length),3);
 const weeks=page.locator('select').filter({hasText:'Alege Săptămâna'});
 await weeks.selectOption({index:2});
 const historic=await page.evaluate(()=>window.from);
 assert.notEqual(historic,'2030-07-04');
 await page.evaluate(()=>{window.from=null;window.clockTime='2030-07-04T23:10:00Z';window.roll();});
 await page.waitForFunction(()=>window.from!==null);
 assert.equal(await page.evaluate(()=>window.from),historic);
 await page.getByRole('button',{name:'Azi',exact:true}).click();
 await page.waitForFunction(()=>window.from==='2030-07-05');
 console.log('PASS local midnight, preserved historical range and return to today');
 // Fast keyboard navigation must work even if there was no idle time on the Hub.
 await page.addInitScript(()=>{window.requestIdleCallback=()=>1;});
 await page.goto('http://127.0.0.1:5178/index.html');
 await page.getByRole('link',{name:/Facturare/}).press('Enter');
 await page.getByRole('heading',{name:'Dashboard Facturare'}).waitFor();
 await page.getByText('Înapoi la Hub').click();
 await page.getByRole('link',{name:/Daily Cash/}).press('Enter');
 await page.getByRole('heading',{name:'Daily Cash Dashboard'}).waitFor();
 assert.deepEqual(errors,[]);
 console.log('PASS cold/warm navigation, fresh reads, date at entry, historic drivers and both XLSX exports');
} finally {await browser.close();}
