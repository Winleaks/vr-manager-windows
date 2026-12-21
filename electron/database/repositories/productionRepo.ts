import { db } from '../db';
import { createProductionTransaction } from './inventoryTransactions';
import { productDisplayName } from '../productDisplayName';

export const productionRepo = {
  getAll: (day?: string) => {
    if (day !== undefined && (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day))) {
      throw Error('Data producției este invalidă.');
    }
    const rows = db.prepare(`
      SELECT p.*, COALESCE(cp.available,fp.is_active) AS active,COALESCE(cp.display_order,fp.display_order) AS display_order, COALESCE(NULLIF(cp.name, ''), fp.name) as product_name, cp.variant_label, fp.production_unit, fp.external_product_id
      FROM productions p
      JOIN finished_products fp ON p.finished_product_id = fp.id
      LEFT JOIN cloud_products cp ON cp.supabase_product_id = fp.external_product_id
      ${day ? 'WHERE p.production_date = ?' : ''}
      ORDER BY p.production_date DESC, p.created_at DESC
    `).all(...(day ? [day] : [])) as Array<{ product_name: string; variant_label: string | null }>;
    return rows.map(row => ({ ...row, product_name: productDisplayName(row.product_name, row.variant_label) }));
  },

  create: (productId: number, quantity: number, date: string, notes: string) => {
    if(db.prepare('SELECT 1 FROM finished_products f JOIN pastry_local_stock_map m ON f.id=m.id WHERE f.id=?').get(productId))
      throw Error('Acest produs este înregistrat din panoul patiseriei.');
    return createProductionTransaction(db, productId, quantity, date, notes);
  }
};
