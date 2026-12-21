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
