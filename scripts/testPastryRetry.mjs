import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
const server=await createServer({configFile:false,server:{host:'127.0.0.1',port:0},plugins:[react(),{
 name:'pastry-retry',configureServer(v){
  v.middlewares.use(async(req,res,next)=>{
   if(!req.url?.startsWith('/__pastry'))return next();
   res.setHeader('Content-Type','text/html');
   res.end(await v.transformIndexHtml('/__pastry','<div id="root"></div><script type="module" src="/scripts/fixtures/pastryRetry.tsx"></script>'));
  });
 }
}]});
let browser;
try{
 await server.listen();
 const {chromium}=createRequire(import.meta.url)(process.env.VR_HUB_PLAYWRIGHT_MODULE||'playwright');
 browser=await chromium.launch({headless:true,executablePath:process.env.VR_HUB_BROWSER_EXECUTABLE});
 const page=await browser.newPage();
 page.setDefaultTimeout(6000);
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 for(const edit of [false,true]){
  await page.goto(server.resolvedUrls.local[0]+'__pastry'+(edit?'?edit':''));
  const open=async()=>{
   if(edit)await page.getByLabel('Motivul modificării').fill('Test');
   else {
    await page.locator('summary').click();
    await page.getByRole('combobox',{name:/Produs/}).selectOption('bun');
   }
  };
  const submit=async qty=>{
   await page.getByLabel(edit?/Total corectat/:/Cantitate/).fill(qty);
   await page.locator('form').evaluate(form=>{form.requestSubmit();form.requestSubmit();});
  };
  await open();
  await submit('3');
  await page.getByText('Confirmare pierdută').waitFor();
  const original=await page.evaluate(()=>window.pastryTest.calls);
  assert.equal(original.length,1);
  await page.evaluate(()=>window.pastryTest.fail=false);
  await submit('4');
  const success=()=>page.waitForFunction(edit=>edit?window.pastryTest.closed:document.querySelector('[role=status]')?.textContent==='Înregistrat.',edit);
  await success();
  assert.notEqual(await page.evaluate(()=>window.pastryTest.calls[1].request),original[0].request);
  await page.reload();
  await open();
  await page.evaluate(()=>window.pastryTest.fail=false);
  await submit('3');
  await success();
  assert.deepEqual(await page.evaluate(()=>window.pastryTest.calls),original);
  assert.equal(await page.evaluate(()=>sessionStorage.length),0);
  console.log('PASS double submit, lost ACK, intervening operation, reload and retry:',edit?'production':'stock');
 }
 await page.goto(server.resolvedUrls.local[0]+'__pastry?recovery');
 await page.getByText(/Salvată local/).waitFor();
 await page.getByText(/Sincronizare confirmată/).waitFor();
 await page.getByText(/Sincronizarea a fost oprită/).waitFor();
 const buttons=page.getByRole('button',{name:'Am verificat'});
 assert.equal(await buttons.count(),2);
 await buttons.first().click();
 await buttons.last().click();
 assert.deepEqual(await page.evaluate(()=>window.pastryTest.calls),['1','2']);
 console.log('PASS recovery notifications: pending operations cannot be dismissed');
 assert.deepEqual(errors,[]);
}finally{await browser?.close();await server.close();}
