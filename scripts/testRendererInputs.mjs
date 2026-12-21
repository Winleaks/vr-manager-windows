import { testProtectedStatement } from './testProtectedStatement.mjs';
// Optional browser regression suite: npm install --no-save playwright, then
// node scripts/testRendererInputs.mjs. VR_HUB_PLAYWRIGHT_MODULE may point to an
// already provisioned Playwright installation instead. All data is synthetic.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { testNavigationMemory } from './testNavigationMemory.mjs';
import { testRecoveryKeySettings } from './testRecoveryKeySettings.mjs';
import { testProtectedDashboard } from './testProtectedDashboard.mjs';
import { testProtectedCompanyOrder } from './testProtectedCompanyOrder.mjs';

const serveOnly = process.argv.includes('--serve');
const externalUrl = process.argv.find((arg) => arg.startsWith('--url='))?.slice(6);
const server = externalUrl ? null : await createServer({
  configFile: false,
  cacheDir: process.env.VR_HUB_VITE_CACHE_DIR,
  plugins: [react(), {
    name: 'input-fixture',
    configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/__input-test')) return next();
        const html = await vite.transformIndexHtml('/__input-test', '<!doctype html><html lang="ro"><head><title>Input regression fixture</title></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/inputEditing.tsx"></script></body></html>');
        res.setHeader('Content-Type', 'text/html');
        res.end(html);
      });
    },
  }],
  // Match the app's Vite setting for checkouts whose directory contains ':'.
  server: { host: '127.0.0.1', port: 5178, strictPort: true, fs: { strict: false } },
});
if (server) await server.listen();
const url = externalUrl || 'http://127.0.0.1:5178/__input-test';
if (serveOnly) {
  console.log(`Synthetic renderer fixture ready: ${url}`);
} else {
  let browser;
  try {
    const require = createRequire(import.meta.url);
    const { chromium } = require(process.env.VR_HUB_PLAYWRIGHT_MODULE || 'playwright');
    browser = await chromium.launch({ headless: true, executablePath: process.env.VR_HUB_BROWSER_EXECUTABLE });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('dialog', async (dialog) => { errors.push(`Unexpected native ${dialog.type()}`); await dialog.dismiss(); });
    // Do not contact fonts/CDNs or any production system during renderer checks.
    await page.route('**/*', (route) => route.request().url().startsWith('http://127.0.0.1:5178/') ? route.continue() : route.abort());
    let run = 0;
    const open = async (testCase, suffix = '') => {
      await page.goto(`${url}?case=${testCase}&run=${++run}${suffix}`);
      await page.waitForFunction(() => Boolean(window.__inputTest));
    };
    const edit = async (field, value, expected = value) => {
      await field.click();
      await field.press('ControlOrMeta+a');
      await field.press('Backspace');
      assert.equal(await field.inputValue(), '', 'the entire draft must remain empty after deletion');
      await field.pressSequentially(value);
      assert.equal(await field.inputValue(), expected);
      assert.equal(await field.evaluate((element) => document.activeElement === element), true);
    };

    if (process.argv.includes('--transfer-only')) {
      await open('transfer');
      const dialog = page.getByRole('dialog', {name:'Încasează cu cardul și transferă'});
      await edit(dialog.getByLabel('Suma plătită cu cardul'), '50.00');
      await edit(dialog.getByLabel('Referința tranzacției'), 'CARD-123');
      assert.equal(await dialog.getByRole('button', {name:'Confirmă încasarea și transferul'}).isDisabled(),true);
      await dialog.getByLabel('Banca', {exact:true}).selectOption('HSBC');
      await dialog.getByText('£20.00', {exact:true}).waitFor();
      await dialog.getByRole('button', {name:'Confirmă încasarea și transferul'}).dblclick();
      await dialog.getByRole('alert').waitFor();
      assert.equal(await dialog.getByLabel('Suma plătită cu cardul').isDisabled(),true);
      await dialog.getByRole('button', {name:'Reia / verifică transferul'}).click();
      await dialog.getByRole('status').filter({hasText:'TGB-10'}).waitFor();
      const calls=await page.evaluate(()=>window.__inputTest.calls);
      assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(calls[0].amount,50);assert.equal(calls[0].bankName,'HSBC');
      assert.deepEqual(errors,[]);
      console.log('PASS transfer form: editable decimal draft, remaining balance, double-click guard, persisted retry request, normal invoice result');
    } else if (process.argv.includes('--statement-only')) {
      await testProtectedStatement(page, open);
      assert.deepEqual(errors, [], 'no renderer errors or native dialogs');
    } else {
    await testProtectedCompanyOrder(page, open);
    await open('clients', '&payment-edit=1');
    await page.getByText('Fixture Company', { exact: true }).click();
    await page.getByRole('button', { name: /Istoric Încasări/ }).click();
    await page.getByTitle('Modifică încasarea', { exact: true }).click();
    const paymentDialog = page.getByRole('dialog', { name: 'Modifică încasarea' });
    const paymentAmount = paymentDialog.getByLabel('Suma încasată (£)');
    await edit(paymentAmount, '820.75');
    await paymentDialog.getByLabel('Motivul modificării').fill('Sumă introdusă greșit');
    const savePayment = paymentDialog.getByRole('button', { name: 'Salvează modificarea' });
    await savePayment.focus(); await page.keyboard.press('Enter');
    assert.equal(await paymentAmount.isDisabled(), true);
    await page.getByText(/Răspuns întrerupt/).waitFor();
    assert.equal(await paymentAmount.inputValue(), '820.75');
    await savePayment.click();
    await paymentDialog.waitFor({ state: 'hidden' });
    const paymentCalls = await page.evaluate(() => window.__inputTest.calls);
    assert.equal(paymentCalls.length, 2);
    assert.deepEqual(paymentCalls[0], paymentCalls[1], 'retry retains operation ID and original revision after ambiguous IPC response');
    assert.equal(paymentCalls[0].amount, 820.75);
    assert.equal(paymentCalls[0].expectedRevision, 12);
    assert.match(paymentCalls[0].operationId, /^[0-9a-f-]{36}$/i);
    await page.getByText(/Încasarea a fost corectată la £820.75/).waitFor();
    await page.getByRole('button', { name: /Istoric Încasări \(3\)/ }).waitFor();
    await open('clients', '&payment-edit=1&role=viewer');
    await page.getByText('Fixture Company', { exact: true }).click();
    await page.getByRole('button', { name: /Istoric Încasări/ }).click();
    assert.equal(await page.getByTitle('Modifică încasarea', { exact: true }).count(), 0);
    console.log('PASS payment correction: decimal draft, keyboard save, pending lock, safe retry, refreshed allocations and Viewer read-only');

    await testProtectedDashboard(page, open);
    await testRecoveryKeySettings(page, open);
    await testNavigationMemory(page, open);
    await open('protected');
    await page.getByText('Sincronizat în Drive. Nu există salvări locale în așteptare.').waitFor();
    await page.evaluate(() => window.__inputTest.setProtectedSync({ state: 'syncing', pending: 2 }));
    await page.getByText(/2 salvări criptate în așteptare/).waitFor();
    const protectedClients = page.getByRole('button', { name: 'Clienți & Entități', exact: true });
    assert.equal(await protectedClients.isEnabled(), true, 'background upload must not disable navigation');
    await protectedClients.click();
    const profileButton = page.getByRole('button', { name: 'Deschide profilul Fixture Company', exact: true });
    await profileButton.waitFor();
    await page.evaluate(() => {
      const registry = window.desktopApi.protectedRegistry;
      window.profileReads = [];
      for (const name of ['getCompanyProfile', 'getCompanies', 'getInvoices', 'getPayments', 'getCreditBalances', 'getCreditNotes', 'getCreditApplications']) {
        const read = registry[name];
        registry[name] = (...args) => { window.profileReads.push(name); return read(...args); };
      }
    });
    await profileButton.click();
    await page.getByText('#TEST-P1', { exact: true }).waitFor();
    const reads = () => page.evaluate(() => window.profileReads.splice(0));
    const initialReads = await reads();
    const group = ['getCompanyProfile'];
    // Both StrictMode mounts consume the same click.
    assert.deepEqual(initialReads, group);
    await page.getByRole('button', { name: 'Reîncarcă facturile' }).click();
    assert.deepEqual(await reads(), group);
    assert.equal(await page.getByText('#OTHER-2', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Editează factura', exact: true }).click();
    await edit(page.getByLabel('Cantitate 1', { exact: true }), '3.5');
    await page.evaluate(() => window.__inputTest.setProtectedSync({ state: 'synced', pending: 0 }));
    await page.getByText('Sincronizat în Drive. Nu există salvări locale în așteptare.').waitFor();
    assert.equal(await page.getByLabel('Cantitate 1', { exact: true }).evaluate(element => document.activeElement === element), true);
    await page.getByRole('button', { name: 'Anulează', exact: true }).click();
    await page.evaluate(() => window.__inputTest.setProtectedSync({ state: 'error', pending: 1, error: 'Salvarea criptată este păstrată (test).' }));
    await page.getByText('Salvarea criptată este păstrată (test).').waitFor();
    await page.getByRole('button', { name: 'Reîncearcă', exact: true }).focus(); await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__inputTest.calls.includes('retry-protected-sync'));
    await page.getByRole('button', { name: 'Istoric încasări', exact: true }).click();
    assert.deepEqual(await reads(), [], 'opening payments reuses the profile');
    await page.evaluate(() => {
      const api = window.desktopApi.protectedRegistry;
      const read = api.getCompanyProfile;
      window.savedAmounts = [];
      let fail = false;
      api.recordPayment = async ({ amount, companyId, companyKey }) => {
        if (companyId !== 1 || companyKey !== 'fixture-company') throw new Error('wrong client');
        window.savedAmounts.push(amount);
        fail = window.savedAmounts.length === 2;
      };
      api.getCompanyProfile = async (...args) => {
        const snapshot = structuredClone(await read(...args));
        if (fail) { fail = false; throw new Error('Simulated failure'); }
        for (const amount of window.savedAmounts) {
          snapshot.invoices[0].paidAmount += amount;
          snapshot.invoices[0].outstanding -= amount;
          snapshot.payments.push({ ...snapshot.payments[0], id: String(amount), amount });
        }
        return snapshot;
      };
    });
    const totals = page.getByRole('region', { name: 'Situație financiară client' });
    for (const amount of ['4', '11']) {
      await page.getByLabel('Suma încasării în GBP').fill(amount);
      await page.getByRole('button', { name: 'Înregistrează', exact: true }).click();
      if (amount === '11') {
        await page.getByText(/Operațiunea a fost salvată/).waitFor();
        assert.equal(await totals.count(), 0);
        await page.getByRole('alert').filter({ hasText: 'Simulated failure' }).getByRole('button').click();
      }
      await totals.getByText(amount === '4' ? '£11.00' : '£0.00', { exact: true }).waitFor();
      const active = totals.getByText('Încasări active', { exact: true }).locator('../..');
      await active.getByText(amount === '4' ? '£14.00' : '£25.00', { exact: true }).waitFor();
      assert.equal(await page.locator('option[value="fixture-invoice"]').count(), amount === '4' ? 1 : 0);
      assert.deepEqual(await reads(), amount === '4' ? group : [...group, ...group]);
    }
    assert.deepEqual(await page.evaluate(() => window.savedAmounts), [4, 11]);
    console.log('PASS protected profile payments, single snapshot, failed refresh and read-only retry');
    console.log('PASS protected background sync: visible pending/error/synced, navigation and input focus retained, keyboard retry');
    await open('sync');
    await page.getByText(/Salvat local — PDF-uri neconfirmate/).waitFor();
    await page.getByText(/Detalii sincronizare documente/).click();
    await page.getByText(/Factura TEST-1: Drive refuză/).waitFor();
    const retryDocuments=page.getByRole('button',{name:'Reîncearcă documentele în Drive'});
    assert.equal(await retryDocuments.innerText(),'','retry action must be icon-only');
    await retryDocuments.focus();await page.keyboard.press('Enter');
    await page.waitForFunction(()=>window.__inputTest.calls.includes('retry-documents'));
    await edit(page.getByLabel('Cantitate test'),'4.25');
    await page.evaluate(()=>window.__inputTest.setDocumentStatus({pending:0,blocked:0,items:[]}));
    await page.getByText(/Salvat local — PDF-uri neconfirmate/).waitFor({state:'hidden',timeout:10000});
    assert.equal(await page.getByLabel('Cantitate test').evaluate(element=>document.activeElement===element),true,'sync updates must not steal input focus');
    await open('sync','&role=viewer');
    await page.getByText(/Salvat local — PDF-uri neconfirmate/).waitFor();
    assert.equal(await page.getByRole('button',{name:'Reîncearcă documentele în Drive'}).count(),0);
    console.log('PASS persistent document warning, details, icon keyboard retry, Viewer denial and input focus preservation');

    await open('numeric');
    await edit(page.getByLabel('Cantitate test'), '3,125', '3.125');
    await edit(page.getByLabel('Preț test'), '1,75', '1.75');
    await page.evaluate(() => window.__inputTest.notify('Nonblocking notice'));
    assert.equal(await page.getByLabel('Preț test').evaluate((element) => document.activeElement === element), true);
    await page.getByRole('button', { name: 'Confirmare test', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Renunță', exact: true }).evaluate((element) => document.activeElement === element), true);
    await page.keyboard.press('Shift+Tab');
    assert.equal(await page.getByRole('button', { name: 'Confirmă', exact: true }).evaluate((element) => document.activeElement === element), true);
    await page.keyboard.press('Tab');
    assert.equal(await page.getByRole('button', { name: 'Renunță', exact: true }).evaluate((element) => document.activeElement === element), true);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('[data-testid="confirmation-result"]').textContent === 'false');
    await edit(page.getByLabel('Preț test'), '0');
    await page.getByRole('button', { name: 'Confirmare test', exact: true }).click();
    await page.getByRole('button', { name: 'Confirmă', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="confirmation-result"]').textContent === 'true');
    await edit(page.getByLabel('Cantitate test'), '12');
    await page.getByRole('button', { name: 'Confirmare test', exact: true }).click();
    await page.evaluate(() => { location.hash = '/another-screen'; });
    await page.waitForFunction(() => document.querySelector('[data-testid="confirmation-result"]').textContent === 'false');
    assert.equal(await page.locator('dialog[open]').count(), 0);
    console.log('PASS numeric deletion/replacement/comma/zero; notice focus; Escape/default-cancel/explicit confirmation');

    await open('clients');
    const search = page.getByPlaceholder('Caută companie după nume, VAT / CUI, CRN...');
    await edit(search, 'Fixture');
    await page.getByRole('button', { name: 'Notificare test' }).click();
    await edit(search, 'Company');
    await page.getByRole('button', { name: 'Confirmare test', exact: true }).click();
    await page.getByRole('button', { name: 'Renunță', exact: true }).click();
    await edit(search, 'Fixture Company');
    assert.equal(await page.getByRole('heading', { name: 'Fixture Company', exact: true }).count(), 1);
    console.log('PASS actual company search before and after feedback');
    await page.getByRole('heading', { name: 'Fixture Company', exact: true }).click();
    await page.getByRole('button', { name: /Magazine Arondate/ }).click();
    const secondStore = page.getByRole('button', { name: 'Vezi facturile magazinului Second Store' });
    await secondStore.focus(); await page.keyboard.press('Enter');
    await page.getByText('#SECOND-2', { exact: true }).waitFor();
    assert.equal(await page.getByText('#TEST-1', { exact: true }).count(), 0);
    await page.getByLabel('Filtrează facturile pe magazin').selectOption('all');
    await page.getByText('#TEST-1', { exact: true }).waitFor();
    console.log('PASS store selection by keyboard scopes invoices; all stores restores both');

    const replaceDecimals = async field => {
      await field.fill('1.95');
      await field.press('End');
      await field.press('Backspace'); await field.press('Backspace');
      assert.equal(await field.inputValue(), '1.', 'decimal separator must survive partial deletion');
      await field.pressSequentially('85');
      assert.equal(await field.inputValue(), '1.85');
    };
    await open('manual');
    await page.getByLabel('Produs din catalog').selectOption('1');
    await page.getByRole('button', { name: 'Adaugă produsul pe factură' }).click();
    await replaceDecimals(page.locator('tbody input').nth(1));
    await edit(page.locator('tbody input').nth(1), '0,85', '0.85');
    await edit(page.locator('tbody input').nth(0), '1.25');

    for (const suffix of ['', '#/facturare/credit-notes?invoice=1']) {
      await open('credit', suffix);
      if (!suffix) await page.getByRole('button', { name: 'Creează Credit Note', exact: true }).click();
      const quantity = page.getByLabel('Cantitate creditată · TEST-1 · Fixture Product');
      const price = page.getByLabel('Preț creditat · TEST-1 · Fixture Product');
      assert.equal(await quantity.isDisabled(), true);
      await page.locator('input[type="checkbox"]').first().check();
      await edit(quantity, '3,125', '3.125');
      await edit(price, '1,75', '1.75');
      await price.fill('');
      await page.getByPlaceholder('Motiv real și suficient pentru audit').fill('Synthetic correction');
      await page.getByRole('button', { name: 'Emite Credit Note', exact: true }).click();
      assert.equal(await page.evaluate(() => window.__inputTest.calls.length), 0);
      await edit(price, '1.75');
      if (suffix) await page.evaluate(() => {
        window.desktopApi.billing.prepareCreditNotePdf = async () => { throw Error('PDF offline'); };
      });
      await page.getByRole('button', { name: 'Emite Credit Note', exact: true }).click();
      await page.waitForFunction(() => window.__inputTest.calls.length === 1);
      const payload = await page.evaluate(() => window.__inputTest.calls[0]);
      assert.equal(payload.items[0].quantity, 3.125);
      assert.equal(payload.items[0].unitAmount, 1.75);
      await quantity.waitFor({ state: 'hidden', timeout: 2500 });
      if (suffix) await page.getByText(/TEST-CN1 a fost emis financiar/).waitFor();
    }
    await open('credit', '#/facturare/credit-notes?invoice=9999');
    await page.getByRole('alert').filter({ hasText: 'Factura selectată nu mai este eligibilă' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Emite Credit Note' }).count(), 0);
    assert.equal(await page.evaluate(() => window.__inputTest.calls.length), 0);
    console.log('PASS normal Credit Notes from both entry paths; blank validation; exact edited submit payload');

    await open('credit', '&role=viewer');
    assert.equal(await page.getByRole('button', { name: 'Creează Credit Note', exact: true }).isDisabled(), true);
    await open('editor');
    await edit(page.getByLabel('Cantitate 1', { exact: true }), '3.25');
    await edit(page.getByLabel('Preț unitar 1', { exact: true }), '1,75', '1.75');
    await replaceDecimals(page.getByLabel('Preț unitar 1', { exact: true }));
    await open('editor', '&role=viewer');
    assert.equal(await page.getByLabel('Cantitate 1', { exact: true }).isDisabled(), true);
    console.log('PASS existing invoice editor; Viewer restrictions retained');

    await open('protected');
    await page.getByRole('button', { name: 'Credit Notes', exact: true }).click();
    const protectedQuantity = page.getByLabel('Cantitate creditată · TEST-P1 · Fixture Product');
    const protectedPrice = page.getByLabel('Preț creditat · TEST-P1 · Fixture Product');
    assert.equal(await protectedQuantity.isDisabled(), true);
    await page.locator('input[type="checkbox"]').first().check();
    await edit(protectedQuantity, '3,125', '3.125');
    await edit(protectedPrice, '1.75');
    await protectedQuantity.fill('');
    await page.getByPlaceholder('Motiv obligatoriu').fill('Synthetic correction');
    await page.getByRole('button', { name: 'Emite Credit Note', exact: true }).click();
    assert.equal(await page.evaluate(() => window.__inputTest.calls.length), 0);
    await edit(protectedQuantity, '3.125');
    await page.getByRole('button', { name: 'Emite Credit Note', exact: true }).click();
    await page.waitForFunction(() => window.__inputTest.calls.length === 1);
    assert.equal(await page.evaluate(() => window.__inputTest.calls[0].items[0].quantity), 3.125);
    await page.getByRole('button', { name: 'Blochează și ieși' }).click();
    await page.waitForFunction(() => !document.querySelector('[role="status"]'));
    console.log('PASS protected Credit Notes deletion/replacement/payload/blank validation; feedback cleared on lock');

    await open('protected');
    await page.getByRole('button', { name: 'Istoric Plăți', exact: true }).click();
    const history = page.locator('div.rounded-2xl').filter({ has: page.getByRole('heading', { name: 'Istoric încasări', exact: true }) });
    await history.getByText('Fixture Company', { exact: true }).waitFor();
    await history.getByText('TEST-P1 · Fixture Store', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Clienți & Entități', exact: true }).click();
    await page.getByRole('button', { name: 'Deschide profilul Fixture Company', exact: true }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Fixture Company', exact: true }).waitFor();
    await page.getByText('#TEST-P1', { exact: true }).waitFor();
    assert.equal(await page.getByText('#OTHER-2', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Editează factura', exact: true }).waitFor();
    if (process.env.VR_PROFILE_SCREENSHOT_DIR) await page.screenshot({ path: process.env.VR_PROFILE_SCREENSHOT_DIR + '/profile.png' });
    await page.getByRole('button', { name: 'Editează factura', exact: true }).click();
    await page.getByLabel('Cantitate 1', { exact: true }).waitFor();
    await edit(page.getByLabel('Cantitate 1', { exact: true }), '4.5');
    await replaceDecimals(page.getByLabel('Preț unitar 1', { exact: true }));
    await page.getByRole('button', { name: 'Anulează', exact: true }).click();
    await page.getByRole('button', { name: 'Emite Credit Note', exact: true }).click();
    await page.getByLabel('Cantitate creditată · TEST-P1 · Fixture Product').waitFor();
    await page.getByRole('navigation', { name: 'Secțiuni profil client' }).getByRole('button', { name: 'Istoric încasări', exact: true }).click();
    assert.equal(await page.getByLabel('Companie', { exact: true }).isDisabled(), true);
    assert.equal(await page.getByLabel('Companie', { exact: true }).inputValue(), '1');
    if (process.env.VR_PROFILE_SCREENSHOT_DIR) await page.screenshot({ path: process.env.VR_PROFILE_SCREENSHOT_DIR + '/payments.png' });
    await page.getByRole('navigation', { name: 'Secțiuni profil client' }).getByRole('button', { name: 'Registru Credit', exact: true }).click();
    await page.getByRole('heading', { name: 'Surse de credit' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Înregistrează', exact: true }).count(), 0);
    await page.getByRole('navigation', { name: 'Secțiuni profil client' }).getByRole('button', { name: 'Magazine & detalii', exact: true }).click();
    await page.getByRole('heading', { name: 'Fixture Store', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Înapoi la lista de clienți' }).click();
    await page.getByRole('button', { name: 'Deschide profilul Other Company', exact: true }).click();
    await page.getByText('#OTHER-2', { exact: true }).waitFor();
    assert.equal(await page.getByText('#TEST-P1', { exact: true }).count(), 0);
    await open('protected');
    await protectedClients.click();
    await profileButton.click();
    await page.getByRole('button', { name: 'Înregistrează plata', exact: true }).click();
    const receiptAmount = page.getByLabel('Suma încasării în GBP');
    assert.equal(await receiptAmount.inputValue(), '15.00');
    await page.evaluate(() => {
      const api = window.desktopApi.protectedRegistry;
      const read = api.getCompanyProfile;
      api.applyCredit = async ({ invoiceId, amount }) => {
        if (invoiceId !== 'fixture-invoice' || amount !== 5) throw Error('Incorrect credit');
        api.getCompanyProfile = async (...args) => {
          const snapshot = structuredClone(await read(...args));
          snapshot.invoices[0].outstanding = 10;
          snapshot.balances[0].available = 0;
          return snapshot;
        };
      };
    });
    await page.locator('.protected-payment-credit select').selectOption('fixture-invoice');
    await page.getByRole('button', { name: 'Aplică credit', exact: true }).click();
    const creditDialog = page.getByRole('dialog', { name: 'Aplică credit' });
    await creditDialog.getByLabel('Suma').fill('5');
    await creditDialog.getByLabel('Motivul aplicării').fill('Test');
    await creditDialog.getByRole('button', { name: 'Confirmă' }).click();
    await totals.getByText('£0.00', { exact: true }).waitFor();
    assert.equal(await receiptAmount.inputValue(), '10.00', 'credit reduces the automatic receipt amount');
    const paymentIssuer = page.locator('select[aria-label="Societate emitentă"]');
    await paymentIssuer.selectOption('vatra');
    assert.equal(await receiptAmount.inputValue(), '');
    await paymentIssuer.selectOption('goodness');
    assert.equal(await receiptAmount.inputValue(), '10.00');
    console.log('PASS protected receipt follows current invoice after credit and issuer switch');

    await open('protected');
    await page.evaluate(() => {
      const api = window.desktopApi.protectedRegistry;
      const read = api.getCompanies;
      api.getCompanies = async () => (await read()).map(row => ({ ...row, id: row.id === 1 ? 8 : 1 }));
      window.receipts = [];
      api.recordPayment = async payload => {
        window.receipts.push(payload);
        const get = api.getPayments;
        api.getPayments = async () => { api.getPayments = get; throw Error('Read interrupted'); };
      };
    });
    await page.getByRole('button', { name: 'Facturi', exact: true }).click();
    await page.getByRole('button', { name: 'Înregistrează plata', exact: true }).first().click();
    const payer = page.getByLabel('Companie', { exact: true });
    await payer.waitFor();
    assert.equal(await payer.inputValue(), '8');
    await page.getByText('Credit disponibil: £5.00', { exact: true }).waitFor();
    assert.equal(await page.locator('option[value="other-invoice"]').count(), 0);
    await page.getByRole('button', { name: 'Înregistrează', exact: true }).click();
    await page.getByText(/Operațiunea a fost salvată/).waitFor();
    assert.equal(await receiptAmount.count(), 0);
    await page.getByRole('button', { name: 'Reîncarcă soldurile' }).click();
    await payer.waitFor();
    assert.equal(await receiptAmount.inputValue(), '');
    const posted = await page.evaluate(() => window.receipts.map(({companyId, companyKey, invoiceId, amount}) =>
      [companyId, companyKey, invoiceId, amount]));
    assert.deepEqual(posted, [[8, 'fixture-company', 'fixture-invoice', 15]]);
    console.log('PASS protected standalone receipt uses current client id, isolates credits and retries reads only');
    await page.getByRole('button', { name: 'Facturi', exact: true }).click();
    const invoicePayment = page.getByRole('button', { name: 'Înregistrează plata', exact: true }).first();
    await invoicePayment.waitFor();
    await page.evaluate(() => { window.desktopApi.protectedRegistry.getInvoices = async () => []; });
    await invoicePayment.click();
    await page.getByText(/Factura selectată nu mai este disponibilă/).waitFor();
    await receiptAmount.fill('15');
    assert.equal(await page.getByRole('button', { name: 'Înregistrează', exact: true }).isDisabled(), true);
    assert.equal(await page.evaluate(() => window.receipts.length), 1);
    console.log('PASS protected payment recipients, keyboard profile navigation, scoped invoices/credit notes/payments, credit and stores');

    await open('protected', '&role=viewer&activation=1');
    assert.equal(await page.getByText(/cheie de recuperare/i).count(), 0);
    assert.equal(await page.getByLabel('Confirmă PIN-ul').count(), 0);
    await page.getByLabel('PIN', { exact: true }).fill('000000');
    await page.getByRole('button', { name: 'Deblochează' }).click();
    await page.getByText(/PIN incorect/).waitFor();
    await page.getByLabel('PIN', { exact: true }).fill('482719');
    await page.getByRole('button', { name: 'Deblochează' }).click();
    await page.getByText('#TEST-P1', { exact: true }).waitFor();
    for (const name of ['Editează factura', 'Schimbă emitentul', 'Înregistrează plata', 'Emite Credit Note', 'Anulează factura', 'Setări', 'Comenzi', 'Factură manuală']) {
      assert.equal(await page.getByRole('button', { name, exact: true }).count(), 0, name + ' hidden on Viewer');
    }
    await page.getByRole('button', { name: 'Deschide factura', exact: true }).first().click();
    await page.getByRole('button', { name: 'Printează factura', exact: true }).first().click();
    await page.getByRole('button', { name: 'Trimite pe WhatsApp', exact: true }).first().click();
    await page.getByRole('button', { name: 'Istoric Plăți', exact: true }).click();
    await page.getByText('TEST-P1 · Fixture Store', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Reversează', exact: true }).count(), 0);
    assert.deepEqual(await page.evaluate(() => window.__inputTest.calls), ['unlock', 'protected-open', 'protected-print', 'protected-share']);
    await page.getByRole('button', { name: 'Clienți & Entități', exact: true }).click();
    await page.getByLabel('Caută companie sau magazin', { exact: true }).fill('Fixture');
    await page.getByRole('button', { name: 'Fixture Company', exact: true }).click();
    await page.getByText('#TEST-P1', { exact: true }).waitFor();
    assert.equal(await page.getByText('#OTHER-2', { exact: true }).count(), 0);
    if (process.env.VR_PROFILE_SCREENSHOT_DIR) await page.screenshot({ path: process.env.VR_PROFILE_SCREENSHOT_DIR + '/viewer.png' });
    console.log('PASS Viewer Writer PIN, read-only navigation, no mutation controls, scoped documents and recipient history');

    await testProtectedStatement(page, open);
    await open('settings');
    await edit(page.getByPlaceholder('Nume Șofer...'), 'Fixture Driver');
    await page.getByRole('button', { name: 'Notificare test' }).click();
    await edit(page.getByPlaceholder('Telefon...'), '0700000000');
    assert.deepEqual(errors, [], 'no renderer errors or native dialogs');
    console.log('PASS personnel fields; no renderer errors or native dialogs');
    }
  } finally {
    await browser?.close();
    await server?.close();
  }
}
