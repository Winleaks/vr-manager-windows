import { createProductionTransaction } from './repositories/inventoryTransactions.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import { initialSchema } from './schema.ts';
import { ensureFinishedProductCatalogSchema, syncFinishedProductCatalog } from './finishedProductCatalog.ts';
import type { VrBakerProduct } from '../integrations/vrBakerApiClient.ts';

const breadId = '11111111-1111-4111-8111-111111111111';
const cakeId = '22222222-2222-4222-8222-222222222222';

function product(overrides: Partial<VrBakerProduct> & Pick<VrBakerProduct, 'id' | 'name'>): VrBakerProduct {
  return {
    id: overrides.id,
    name: overrides.name,
    nameRo: overrides.nameRo || '',
    variantLabel: overrides.variantLabel || '',
    unit: overrides.unit || 'buc',
    category: overrides.category || 'bakery',
    priceStandard: overrides.priceStandard || 0,
    displayOrder: overrides.displayOrder ?? null,
    available: overrides.available !== false,
  };
}

test('catalog schema migration preserves legacy finished products', () => {
  const connection = new Database(':memory:');
  try {
    connection.exec(`
      CREATE TABLE finished_products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        production_unit TEXT NOT NULL DEFAULT 'buc',
        current_stock REAL NOT NULL DEFAULT 0,
        is_active INTEGER DEFAULT 1,
        updated_at DATETIME
      );
      INSERT INTO finished_products (name, current_stock) VALUES ('Produs vechi', -3);
    `);
    ensureFinishedProductCatalogSchema(connection);
    ensureFinishedProductCatalogSchema(connection);
    assert.deepEqual(connection.prepare(`
      SELECT name, name_ro, current_stock, external_product_id, catalog_source, source_category, standard_price, display_order
      FROM finished_products
    `).get(), {
      name: 'Produs vechi',
      name_ro: 'Produs vechi',
      current_stock: -3,
      external_product_id: null,
      catalog_source: 'manual',
      source_category: null,
      standard_price: 0,
      display_order: null,
    });
  } finally {
    connection.close();
  }
});

test('VR Baker catalog replaces manual products while preserving matched stock and recipes', () => {
  const connection = new Database(':memory:');
  connection.pragma('foreign_keys = ON');
  connection.exec(initialSchema);
  try {
    const matchedId = Number(connection.prepare(`
      INSERT INTO finished_products (name, current_stock) VALUES ('Pâine - 500g', -2)
    `).run().lastInsertRowid);
    const oldManualId = Number(connection.prepare(`
      INSERT INTO finished_products (name, current_stock) VALUES ('Produs manual vechi', 7)
    `).run().lastInsertRowid);
    connection.prepare(
      'INSERT INTO recipes (finished_product_id, batch_size) VALUES (?, 1)',
    ).run(matchedId);

    const first = syncFinishedProductCatalog(connection, [
      product({ id: breadId, name: 'Bread', nameRo: 'Pâine', variantLabel: '500g', priceStandard: 2.5, displayOrder: 4 }),
      product({ id: cakeId, name: 'Cake', nameRo: 'Cozonac', priceStandard: 8, displayOrder: 2 }),
    ]);
    assert.deepEqual(first, {
      received: 2,
      created: 1,
      updated: 1,
      linked: 1,
      archivedManual: 1,
      deactivatedRemote: 0,
    });
    assert.deepEqual(connection.prepare(`
      SELECT id, name, name_ro, current_stock, external_product_id, catalog_source, standard_price, display_order, is_active
      FROM finished_products WHERE id = ?
    `).get(matchedId), {
      id: matchedId,
      name: 'Bread - 500g',
      name_ro: 'Pâine - 500g',
      current_stock: -2,
      external_product_id: breadId,
      catalog_source: 'vrbaker',
      standard_price: 2.5,
      display_order: 4,
      is_active: 1,
    });
    assert.equal((connection.prepare(
      'SELECT finished_product_id FROM recipes WHERE finished_product_id = ?',
    ).get(matchedId) as { finished_product_id: number }).finished_product_id, matchedId);
    assert.equal((connection.prepare(
      'SELECT is_active FROM finished_products WHERE id = ?',
    ).get(oldManualId) as { is_active: number }).is_active, 0);

    const second = syncFinishedProductCatalog(connection, [
      product({ id: breadId, name: 'Bread', nameRo: 'Pâine', variantLabel: '600g', priceStandard: 3, displayOrder: 1 }),
    ]);
    assert.equal(second.created, 0);
    assert.equal(second.updated, 1);
    assert.equal(second.deactivatedRemote, 1);
    assert.deepEqual(connection.prepare(`
      SELECT name, name_ro, current_stock, standard_price, display_order FROM finished_products WHERE id = ?
    `).get(matchedId), { name: 'Bread - 600g', name_ro: 'Pâine - 600g', current_stock: -2, standard_price: 3, display_order: 1 });
    assert.equal((connection.prepare(
      'SELECT is_active FROM finished_products WHERE external_product_id = ?',
    ).get(cakeId) as { is_active: number }).is_active, 0);
  } finally {
    connection.close();
  }
});

test('duplicate external products are rejected before local catalog changes', () => {
  const connection = new Database(':memory:');
  connection.exec(initialSchema);
  try {
    connection.prepare("INSERT INTO finished_products (name) VALUES ('Manual')").run();
    assert.throws(() => syncFinishedProductCatalog(connection, [
      product({ id: breadId, name: 'Bread A' }),
      product({ id: breadId, name: 'Bread B' }),
    ]), /duplicate/);
    assert.deepEqual(connection.prepare(
      'SELECT name, is_active, external_product_id FROM finished_products',
    ).all(), [{ name: 'Manual', is_active: 1, external_product_id: null }]);
  } finally {
    connection.close();
  }
});

test('products hidden from ordering can be produced and reactivated without losing history', () => {
  const db = new Database(':memory:');
  try {
    db.exec(initialSchema);
    const hidden = product({ id: breadId, name: 'Bread', available: false });
    syncFinishedProductCatalog(db, [hidden]);
    const row = db.prepare('SELECT id FROM finished_products WHERE is_active = 1').get() as { id: number };
    db.prepare('INSERT INTO recipes (finished_product_id, batch_size) VALUES (?, 1)').run(row.id);
    db.exec(`INSERT INTO raw_materials (name, unit, current_stock) VALUES ('Făină', 'kg', 20);
      INSERT INTO recipe_items (recipe_id, raw_material_id, quantity) VALUES (1, 1, 1);`);
    createProductionTransaction(db, row.id, 12, '2026-12-01', '');
    syncFinishedProductCatalog(db, [product({ id: cakeId, name: 'Cake' })]);
    syncFinishedProductCatalog(db, [hidden]);
    assert.deepEqual(db.prepare(`SELECT fp.id, fp.is_active, fp.current_stock, p.quantity_produced
      FROM finished_products fp JOIN recipes r ON r.finished_product_id = fp.id
      JOIN productions p ON p.finished_product_id = fp.id`).all(),
      [{ id: row.id, is_active: 1, current_stock: 12, quantity_produced: 12 }]);
  } finally { db.close(); }
});

test('automatic refresh keeps unmatched manual and absent remote products active',()=>{
  const db=new Database(':memory:');
  try {
    db.exec(initialSchema);
    db.exec("INSERT INTO finished_products(name,current_stock) VALUES ('Local',7)");
    syncFinishedProductCatalog(db,[product({id:breadId,name:'Bread'})],true);
    syncFinishedProductCatalog(db,[product({id:cakeId,name:'Cake',available:false})],true);
    assert.deepEqual(db.prepare('SELECT name FROM finished_products WHERE is_active=1 ORDER BY id').pluck().all(),['Local','Bread','Cake']);
    assert.equal(db.prepare("SELECT current_stock FROM finished_products WHERE name='Local'").pluck().get(),7);
  } finally {db.close();}
});
