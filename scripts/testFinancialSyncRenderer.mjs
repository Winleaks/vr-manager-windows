import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
const server=await createServer({configFile:false,plugins:[react(),{name:'financial-sync-fixture',configureServer(v){v.middlewares.use(async(req,res,next)=>{if(!req.url?.startsWith('/__sync'))return next();res.setHeader('Content-Type','text/html');res.end(await v.transformIndexHtml('/__sync','<!doctype html><html><body><div id="root"></div><script type="module" src="/scripts/fixtures/financialSync.tsx"></script></body></html>'));});}}],server:{host:'127.0.0.1',port:0}});
await server.listen();let browser;
try{const {chromium}=createRequire(import.meta.url)(process.env.VR_HUB_PLAYWRIGHT_MODULE||'playwright');browser=await chromium.launch({headless:true,executablePath:process.env.VR_HUB_BROWSER_EXECUTABLE});const page=await browser.newPage({viewport:{width:1280,height:900}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(server.resolvedUrls.local[0]+'__sync');const banner=page.locator('aside');await banner.getByText('Modificările financiare sunt sincronizate cu platforma clienților.').waitFor();
 assert.equal(await page.evaluate(()=>window.__sync.reads),1);
 await page.evaluate(()=>window.__sync.mode='blocked');await banner.getByText(/corectarea asocierii/).waitFor({timeout:8000});await page.getByText('Magazine afectate: Magazin test').waitFor();await page.screenshot({path:'/private/tmp/hub-sync-association.png',fullPage:true});
 assert.equal(await page.evaluate(()=>window.__sync.reads),2);
 await banner.getByRole('button',{name:'Reîncearcă sincronizarea'}).click();await banner.getByText('Modificările financiare sunt sincronizate cu platforma clienților.').waitFor();assert.equal(await page.evaluate(()=>window.__sync.calls),1);
 await page.evaluate(()=>window.__sync.mode='running');await banner.getByText('Sincronizarea financiară este în curs…').waitFor({timeout:8000});
 await page.evaluate(()=>window.__sync.mode='temporary');await banner.getByText(/Reîncercare automată/).waitFor({timeout:8000});assert.deepEqual(errors,[]);console.log('PASS: clean/blocked/running/transient states, affected stores, latest confirmation and manual retry refresh.');
 // Hold an outdated poll across a successful manual document retry.
 await page.evaluate(()=>{
   const api=window.desktopApi;
   const read=api.billing.getSyncOverview;
   const pending={pending:1,items:[],canRetry:true};
   api.system={retryDocumentSync:async()=>({pending:0,items:[],canRetry:true})};
   api.billing.getSyncOverview=async()=>{
     const result=await read();
     api.billing.getSyncOverview=()=>new Promise(resolve=>{
       window.__sync.release=()=>resolve({financial:null,documents:pending});
     });
     return {...result,documents:pending};
   };
 });
 const retry=page.getByRole('button',{name:'Reîncearcă documentele în Drive'});
 await retry.waitFor({timeout:8000});
 await page.waitForFunction(()=>!!window.__sync.release,null,{timeout:8000});
 await retry.click();
 await retry.waitFor({state:'hidden'});
 await page.evaluate(()=>window.__sync.release());
 await page.getByText('Starea sincronizării financiare nu este disponibilă').waitFor();
 assert.equal(await retry.count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS: stale document status ignored after retry, independent financial error.');
 await page.evaluate(()=>{
   window.desktopApi.billing.getSyncOverview=async()=>({
     financial:null, documents:{verificationPending:true,canRetry:false,statusMessage:'Verificare pe Writer'}
   });
   window.__sync.ready();
 });
 await page.getByText('Verificare pe Writer').waitFor({timeout:2000});
 // The settings fixture is independently mounted as Writer. Only the banners changed role.
 assert.equal(await banner.getByRole('button',{name:'Reîncearcă sincronizarea',exact:true}).count(),0);
 await page.evaluate(()=>{
   window.desktopApi.billing.getSyncOverview=async()=>({
     financial:{writer:false,pending:0,blocked:[]},documents:{pending:0}
   });
   window.__sync.ready();
 });
 await page.getByText(/gestionată de calculatorul principal/).waitFor({timeout:2000});
 assert.equal(await page.getByText('Verificare pe Writer').count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS: no stale Writer retry on Viewer, immediate recovery after verification.');
 // A Writer retry may finish after a Viewer overview has already been applied.
 await page.evaluate(()=>{
   const pending={pending:1,items:[],canRetry:true};
   window.desktopApi.billing.getSyncOverview=async()=>({financial:{writer:true,pending:0,blocked:[]},documents:pending});
   window.desktopApi.system.retryDocumentSync=()=>new Promise(resolve=>{
     window.__sync.finishRetry=()=>resolve(pending);
   });
   window.__sync.ready();
 });
 await retry.click({timeout:2000});
 await page.evaluate(()=>{
   window.desktopApi.billing.getSyncOverview=async()=>({financial:{writer:false,pending:0,blocked:[]},documents:{canRetry:false,pending:0}});
   window.__sync.ready();
 });
 await retry.waitFor({state:'hidden',timeout:2000});
 await page.evaluate(()=>{window.__sync.finishRetry();return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
 assert.equal(await retry.count(),0,'a delayed Writer response must not restore controls on Viewer');
 assert.deepEqual(errors,[]);
 console.log('PASS: ignored delayed Writer document retry on Viewer.');
}finally{await browser?.close();await server.close();}
