// Run against a local Vite build. Synthetic IPC only, all browser requests intercepted.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import path from 'node:path';
import ExcelJS from 'exceljs';
const {chromium}=createRequire(import.meta.url)(process.env.VR_HUB_PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({headless:true,executablePath:process.env.VR_HUB_BROWSER_EXECUTABLE});
try {
 const page=await browser.newPage();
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
   dailyCash:{getActiveDay:method('day',null),onDayRolledOver:subscribe,onDayRolloverError:subscribe,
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
  constructor(...args){if(args.length)super(...args);else super('2030-02-03T14:00:00Z');}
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
    assert.deepEqual(result.calls.sort(),['day','drivers','employees','products','role','transactions','dailyReport'].sort());
    assert.equal(await page.evaluate(()=>window.from),'2030-02-03');
   }
   if(link==='Facturare')assert.deepEqual(result.calls.sort(),['issuers','stats']);
   console.log(link,n+1,result.ms,result.calls.join(','));
  }
 }
 console.log('Scripts loaded during navigation',files.slice(before).filter(f=>f.endsWith('.js')));
 assert.deepEqual(files.slice(before).filter(f=>f.endsWith('.js')),[]);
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
