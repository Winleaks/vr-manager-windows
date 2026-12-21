import type Database from 'better-sqlite3';

// SQLite total_changes covers this connection, data_version covers other
// connections. A replacement must invalidate even if both counters coincide.
const generations = new WeakMap<Database.Database, number>();
let next = 0;
export function readRevision(db: Database.Database) {
  if (!generations.has(db)) generations.set(db, ++next);
  const row = db.prepare('SELECT total_changes() AS writes, data_version AS external FROM pragma_data_version').get() as {
    writes: number; external: number;
  };
  return [generations.get(db), row.writes, row.external].join('.');
}
