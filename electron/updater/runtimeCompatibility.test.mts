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
