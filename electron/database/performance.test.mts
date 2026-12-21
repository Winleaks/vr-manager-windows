import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initialSchema } from './schema.ts';
import { dashboardSummary } from './dashboard.ts';
import { readRevision } from './readRevision.ts';
import { reusableAutomaticBackup } from './cloudSyncPolicy.ts';
import { isChannelAllowedForRole } from '../device/viewerPolicy.ts';

test('dashboard counts only visible production and includes alerts at the threshold', () => {
  const db = new Database(':memory:');
  db.exec(initialSchema);
  db.exec(`INSERT INTO raw_materials(name,unit,current_stock,minimum_stock) VALUES('A','kg',0,1),('B','kg',1,1),('C','kg',2,1);
    INSERT INTO finished_products(name,external_product_id) VALUES('P','test');
    INSERT INTO cloud_products(name,variant_label,supabase_product_id) VALUES('Bread','Small','test');
    INSERT INTO productions(finished_product_id,production_date,quantity_produced) VALUES(NULL,'2026-01-01',3),(1,'2026-01-02',1);
    WITH RECURSIVE ids(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM ids WHERE n<101)
      INSERT INTO productions(finished_product_id,production_date,quantity_produced) SELECT 1,'2026-01-01',n FROM ids;`);
  const summary = dashboardSummary(db,'2026-01-01');
  assert.equal(summary.totalRawMaterials,3);
  assert.equal(summary.productionsToday,101);
  assert.equal(summary.alerts,2);
  assert.deepEqual(summary.alertItems.map((row:any)=>row.name),['A','B']);
  db.exec('BEGIN; DELETE FROM productions;');
  assert.equal(dashboardSummary(db,'2026-01-01').productionsToday,0);
  db.exec('ROLLBACK');
  assert.deepEqual(dashboardSummary(db,'2026-01-01'),summary);
  db.close();
});

test('cash poll revision skips idle reads but changes for local writes, other connections and replacement', t => {
  const folder = mkdtempSync(join(tmpdir(),'vr-revision-'));
  const path = join(folder,'test.db');
  const db = new Database(path), other = new Database(path);
  t.after(()=>{ db.close(); other.close(); rmSync(folder,{recursive:true,force:true}); });
  db.exec('CREATE TABLE data(value INTEGER); INSERT INTO data VALUES (0)');
  const initial = readRevision(db);
  assert.equal(readRevision(db),initial);
  db.exec('UPDATE data SET value=1');
  const changed = readRevision(db);
  assert.notEqual(changed,initial);
  other.exec('UPDATE data SET value=2');
  assert.notEqual(readRevision(db),changed);
  assert.notEqual(readRevision(db),readRevision(other));
});

test('Drive skips only a verified recent automatic copy in the correct folder', () => {
  const expected = {name:'primary.db',parentId:'dir',md5Checksum:'aabb',size:12};
  const now = Date.now();
  const valid = {trashed:false,id:'ok',name:expected.name,parents:['dir'],md5Checksum:'aabb',size:'12',modifiedTime:new Date(now-1000).toISOString()};
  assert.equal(reusableAutomaticBackup(valid,expected,now)?.fileId,'ok');
  for (const change of [{trashed:true},{trashed:undefined},{id:null},{name:'other'},{parents:['wrong']},{size:'11'},{md5Checksum:'cc'},{modifiedTime:null},
    {modifiedTime:new Date(now-600000).toISOString()},{modifiedTime:new Date(now+1000).toISOString()}]) {
    assert.equal(reusableAutomaticBackup({...valid,...change},expected,now),null);
  }
});

test('Viewer has only read access to optimized inventory and sync paths', () => {
  for (const channel of ['get-dashboard-summary','system:getPdfFonts']) {
    assert.equal(isChannelAllowedForRole('viewer',channel),true);
  }
  for (const channel of ['add-production','billing:publishNow','driver-cash-sync']) {
    assert.equal(isChannelAllowedForRole('viewer',channel),false);
  }
});

test('production day and recent stock history have ordered indexes without temporary sorts', t => {
  const db = new Database(':memory:');
  t.after(() => db.close());
  db.exec(initialSchema);
  for (const [sql, index] of [
    ["SELECT p.* FROM productions p JOIN finished_products fp ON p.finished_product_id=fp.id WHERE p.production_date='2026-01-01' ORDER BY p.production_date DESC,p.created_at DESC", 'idx_productions_day_created'],
    ['SELECT sm.* FROM stock_movements sm JOIN raw_materials rm ON rm.id=sm.raw_material_id ORDER BY sm.created_at DESC LIMIT 100', 'idx_stock_movements_created'],
  ]) {
    const plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all().map((row: any) => row.detail).join(' ');
    assert.ok(plan.includes(index), plan);
    assert.doesNotMatch(plan, /TEMP B-TREE/);
  }
});
