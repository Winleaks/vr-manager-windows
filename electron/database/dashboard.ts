import type Database from 'better-sqlite3';

// Look up each product/day pair using the existing product-first covering index.
export const productionCountQuery = `SELECT count(*) FROM finished_products fp
  CROSS JOIN productions p WHERE p.finished_product_id=fp.id AND p.production_date=?`;

export function dashboardSummary(db: Database.Database, day: string) {
  // Match the inventory and production exports, including their join semantics.
  return db.transaction(() => {
    const counts = db.prepare(`SELECT
      (SELECT count(*) FROM raw_materials) AS totalRawMaterials,
      (${productionCountQuery}) AS productionsToday`).get(day) as {
      totalRawMaterials: number; productionsToday: number;
    };
    const alertItems = db.prepare(`SELECT r.id,r.name,r.name_ro,r.current_stock,r.minimum_stock,r.unit,c.name AS category_name
      FROM raw_materials r LEFT JOIN categories c ON c.id=r.category_id
      WHERE r.current_stock <= r.minimum_stock ORDER BY r.name`).all();
    return { ...counts, alerts: alertItems.length, alertItems };
  })();
}
