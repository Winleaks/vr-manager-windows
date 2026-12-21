import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import compatibility from '../../scripts/runtimeCompatibility.cjs';
import store from '../../component-runtime/store.cjs';

const { compatibilityIdForFile } = compatibility;
const { hash } = store;

// Review or retire the corresponding alias on the next intentional runtime change.
for (const file of ['component-runtime/store.cjs', 'electron/database/db.ts']) {
  test('only the reviewed lint correction retains the 0.1.166 runtime ID for ' + file, () => {
    const source = readFileSync(new URL('../../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    const end = source.indexOf('version: 6,');
    const original = file.endsWith('.ts')
      ? source.slice(0, end).replaceAll('catch {', 'catch (e) {') + source.slice(end)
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
