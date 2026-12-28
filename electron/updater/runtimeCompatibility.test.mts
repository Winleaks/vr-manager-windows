import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import compatibility from '../../scripts/runtimeCompatibility.cjs';
import store from '../../component-runtime/store.cjs';

const { compatibilityIdForFile } = compatibility;
const { hash } = store;

// Review or retire the corresponding alias on the next intentional runtime change.
test('schema 31 requires a new runtime while previously reviewed binaries keep their identities', () => {
  const revisions = [
    ['electron/database/db.ts', 'a0e860a68be7800382d285a181da0c21e7d30deb77f9f3e8acf3da25f774a000', '8b29753429eef03695a986f59cab9e836339cf04ad552fffff2578078aa422fb'],
    ['electron/database/db.ts', 'd18da99673a90fa0f48eac1304712c19b92f00f8f7d44c3a694a1d6f8cab3bbd', 'e1be3771149f75dbdf165cbdc2e3e13b4ad1b70c90232b1b619480f41dd46d57'],
    ['electron/database/creditNotes.ts', '63702f0183c1bc52b1ab4c5cb888da4cfc68e9827d6fe49c04ff2f65515d047f', '9c81e51575a309518b0ae2e7748507f872db3b357b24dcf83c9f043801cb8620'],
    ['electron/database/creditNotes.ts', 'ec232f28b84846b4b6f38d01cdf9e09a694c4be261613daa0d3adcb88cf1b445', '38e00b0a049b78a59ada1931a6439f8f8f882e82add0d9bfa5707bb20ce7e8df'],
  ];
  for (const [file, reviewed, original] of revisions) {
    assert.equal(compatibilityIdForFile(file, reviewed), original);
    const source = readFileSync(new URL('../../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    for (const bytes of [source, source.replaceAll('\n','\r\n')]) {
      const current = hash(bytes);
      assert.notEqual(current, original);
      assert.equal(compatibilityIdForFile(file, current), current);
    }
  }
});

for (const file of ['component-runtime/store.cjs']) {
  test('only reviewed lint and optional index changes retain the 0.1.166 runtime ID for ' + file, () => {
    const source = readFileSync(new URL('../../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    const beforeIndexes = source.replace('import { postMigrationIndexes, initialSchema, seedData }', 'import { initialSchema, seedData }')
      .replace('  db.exec(postMigrationIndexes)\n', '');
    const end = beforeIndexes.indexOf('version: 6,');
    const original = file.endsWith('.ts')
      ? beforeIndexes.slice(0, end).replaceAll('catch {', 'catch (e) {') + beforeIndexes.slice(end)
      : source.replace('[A-Za-z0-9_./-]', '[A-Za-z0-9_.\\/-]');
    for (const eol of ['\n', '\r\n']) {
      const before = hash(original.replaceAll('\n', eol));
      const after = hash(source.replaceAll('\n', eol));
      assert.notEqual(before, after);
      assert.equal(compatibilityIdForFile(file, after), before);
      assert.equal(compatibilityIdForFile(file, before), before);
      assert.equal(compatibilityIdForFile('other/' + file, after), after);
      const changed = hash(source.replaceAll('\n', eol) + 'void 0;');
      assert.equal(compatibilityIdForFile(file, changed), changed);
    }
  });
}

test('only the reviewed Browserslist data change preserves the installed runtime', () => {
  const lock = JSON.parse(readFileSync(new URL('../../package-lock.json', import.meta.url), 'utf8'));
  const key = 'node_modules/caniuse-lite';
  const original = structuredClone(lock);
  const normalized = compatibility.lockForRuntimeId(lock);
  assert.deepEqual(lock, original);
  assert.equal(normalized.packages[key].version, '1.0.30001800');
  assert.equal(lock.packages[key].version, '1.0.30001835');
  assert.equal(normalized.version, undefined);
  assert.equal(normalized.packages[''].version, undefined);

  for (const change of [{ dev: false }, { version: '1.0.30001836' }, { resolved: 'other' }, { integrity: 'other' }]) {
    const modified = structuredClone(lock);
    Object.assign(modified.packages[key], change);
    assert.deepEqual(compatibility.lockForRuntimeId(modified).packages[key], modified.packages[key]);
  }

  const withNativeChange = structuredClone(lock);
  withNativeChange.packages['node_modules/better-sqlite3'].version = 'changed';
  assert.notDeepEqual(compatibility.lockForRuntimeId(withNativeChange), normalized);
});

test('0.1.169 only accepts the compatible 0.1.168 channel and never selects an installer', () => {
  const previous = { version: '0.1.168', runtime: 'installed' };
  const mode = compatibility.updateMode;
  assert.equal(mode('0.1.169', 'installed', previous), 'components');
  assert.throws(() => mode('0.1.169', 'changed', previous), /requires the compatible signed/);
  assert.throws(() => mode('0.1.169', 'installed', undefined), /requires the compatible signed/);
  const older = { ...previous, version: '0.1.167' };
  assert.throws(() => mode('0.1.169', 'installed', older), /requires the compatible signed/);
  assert.equal(mode('0.1.168', 'installed', older), 'components');
  assert.throws(() => mode('0.1.168', 'changed', older), /requires the compatible signed/);
});

test('0.1.170 requires the compatible 0.1.169 channel and cannot fall back to a full installer', () => {
  const mode = compatibility.updateMode;
  const previous = { version: '0.1.169', runtime: 'installed' };
  assert.equal(mode('0.1.170', 'installed', previous), 'components');
  for (const invalid of [undefined, { ...previous, version: '0.1.168' }, { ...previous, runtime: 'different' }]) {
    assert.throws(() => mode('0.1.170', 'installed', invalid), /requires the compatible signed 0\.1\.169/);
  }
});

test('only the reviewed profile query retains the installed visibility schema identity', () => {
  const file = 'electron/database/normalBillingVisibility.ts';
  const source = readFileSync(new URL('../../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const schema = source.slice(0, source.indexOf('// A read-only projection'));
  assert.equal(hash(schema), 'a42316cc47194697f102eaa29ffb8e02ae60793968a5406b31fbaa30aeded81b');
  for (const [eol, expected] of [['\n', 'fd8cfd9485faa1e737de3e241da07eb4889ebef9074e1cba9d18ede6708356b7'],
    ['\r\n', '961e523ce2c463a1da3d11c748b14180507207c8fe7d7d16d4f93ad24ef39473']]) {
    const bytes = source.replaceAll('\n', eol);
    assert.equal(compatibilityIdForFile(file, hash(bytes)), expected);
    const changed = hash(bytes.replace('hidden INTEGER', 'hidden TEXT'));
    assert.equal(compatibilityIdForFile(file, changed), changed);
  }
});

test('0.1.171 accepts only the reviewed 0.1.170 runtime and cannot select an installer', () => {
  const files = [
    ['electron/database/billingPublication.ts', 'e1bd2512955518d3b78dd3cd496c907cf5f96b16409794c8d007d754c8d070a7', '09bc89ef6c6d1fab559e85a7ba4f04527c6d010890a68d794b61902c4a0abc00'],
    ['electron/database/invoicePaymentTerms.ts', '69a5e77631ca66d529d1582de916ee8fb50f6d3303b4e4ff47426979eaf9093b', 'a453a4b39baf0c7ac41ae66012d39c69c4fcc595823b40a52cdf25b0c4eab08f'],
    ['electron/database/repositories/billingTransactions.ts', 'de4a6d5e289d87b828a7d792a53793d2556a961b98d8606e30e9c3d83ab31f31', 'ff8af2904aefae023f4a0c7cac6655087e68ee962526f57412aca2b06c3c2dac'],
    ['electron/database/schema.ts', '67c887a191bbe63c2461a31800e40ee978d84863bec36de30d19bec61ece443b', '343c793ed1823b16af4cb9a04da077500946b525645b8df18e00bf7518b4f15d'],
  ];
  for (const [file, lf, crlf] of files) {
    const source = readFileSync(new URL('../../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    for (const [bytes, expected] of [[source, lf], [source.replaceAll('\n', '\r\n'), crlf]]) {
      assert.equal(compatibilityIdForFile(file, hash(bytes)), expected);
      const changed = hash(bytes + 'ALTER TABLE invoices ADD COLUMN extra TEXT;');
      assert.equal(compatibilityIdForFile(file, changed), changed);
    }
  }
  const previous = { version: '0.1.170', runtime: 'installed' };
  assert.equal(compatibility.updateMode('0.1.171', 'installed', previous), 'components');
  for (const invalid of [undefined, { ...previous, version: '0.1.169' }, { ...previous, runtime: 'different' }]) {
    assert.throws(() => compatibility.updateMode('0.1.171', 'installed', invalid), /requires the compatible signed/);
  }
});
