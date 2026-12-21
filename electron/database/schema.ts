// Keep localtime out of the index. Legacy values such as 'now' must never
// invoke a non-deterministic date function when inserting or upgrading.
export const cashCreatedJulian = "CASE WHEN created_at GLOB '????-??-??*' THEN julianday(created_at) END";

// These tables and columns exist only after the driver cash migrations.
export const driverCashIndexes = `
CREATE INDEX IF NOT EXISTS idx_cash_root ON cash_transactions(driver_cash_root) WHERE driver_cash_root IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cash_receipt_driver_date ON driver_cash_receipts(driver_id, recorded_at_ms);
CREATE INDEX IF NOT EXISTS idx_cash_operation_root ON driver_cash_operations(root_id, state);
`;

// Optional lookup indexes. Install after the payment, publication and Drive
// migrations, including when opening an existing database at the latest version.
export const billingReadIndexes = `
CREATE INDEX IF NOT EXISTS idx_payment_company_date ON payments(company_id, payment_date);
CREATE INDEX IF NOT EXISTS idx_payment_edits ON billing_audit_events(event_type) WHERE event_type='payment_updated';
CREATE INDEX IF NOT EXISTS idx_drive_cleanup_due ON invoice_drive_identity(cleanup_retry_at)
  WHERE cleanup!='[]' AND verified_checksum IS NOT NULL AND cleanup_attempts<8;
CREATE INDEX IF NOT EXISTS idx_drive_cleanup_error ON invoice_drive_identity(invoice_id) WHERE cleanup_error IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_drive_identity_file ON invoice_drive_identity(file_id) WHERE file_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_invoice_drive_file ON invoices(drive_file_id) WHERE drive_file_id IS NOT NULL;
`;

export const postMigrationIndexes = driverCashIndexes + billingReadIndexes;

export const initialSchema = `
CREATE TABLE IF NOT EXISTS pastry_daily_cache(day TEXT PRIMARY KEY, payload TEXT NOT NULL, updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pastry_managed_products(external_id TEXT PRIMARY KEY);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  contact TEXT,
  phone TEXT,
  email TEXT,
  notes TEXT,
  is_active BOOLEAN DEFAULT 1
);

CREATE TABLE IF NOT EXISTS raw_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  name_ro TEXT,
  category_id INTEGER,
  unit TEXT NOT NULL,
  current_stock REAL NOT NULL DEFAULT 0,
  minimum_stock REAL NOT NULL DEFAULT 0,
  supplier_id INTEGER,
  notes TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(category_id) REFERENCES categories(id),
  FOREIGN KEY(supplier_id) REFERENCES suppliers(id)
);

CREATE TABLE IF NOT EXISTS finished_products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  name_ro TEXT,
  category_id INTEGER,
  production_unit TEXT NOT NULL DEFAULT 'buc',
  current_stock REAL NOT NULL DEFAULT 0,
  external_product_id TEXT,
  catalog_source TEXT NOT NULL DEFAULT 'manual',
  source_category TEXT,
  standard_price REAL NOT NULL DEFAULT 0,
  display_order INTEGER,
  notes TEXT,
  is_active BOOLEAN DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(category_id) REFERENCES categories(id)
);

CREATE TABLE IF NOT EXISTS recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  finished_product_id INTEGER UNIQUE,
  batch_size REAL NOT NULL DEFAULT 1,
  notes TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(finished_product_id) REFERENCES finished_products(id)
);

CREATE TABLE IF NOT EXISTS recipe_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipe_id INTEGER,
  raw_material_id INTEGER,
  quantity REAL NOT NULL,
  FOREIGN KEY(recipe_id) REFERENCES recipes(id),
  FOREIGN KEY(raw_material_id) REFERENCES raw_materials(id)
);

CREATE TABLE IF NOT EXISTS productions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  finished_product_id INTEGER,
  quantity_produced REAL NOT NULL,
  production_date DATE NOT NULL,
  shift TEXT,
  notes TEXT,
  created_by TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  status TEXT DEFAULT 'confirmed',
  FOREIGN KEY(finished_product_id) REFERENCES finished_products(id)
);

CREATE TABLE IF NOT EXISTS stock_receptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reception_date DATE NOT NULL,
  supplier_id INTEGER,
  notes TEXT,
  created_by TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(supplier_id) REFERENCES suppliers(id)
);

CREATE TABLE IF NOT EXISTS reception_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reception_id INTEGER,
  raw_material_id INTEGER,
  quantity REAL NOT NULL,
  unit_price REAL,
  FOREIGN KEY(reception_id) REFERENCES stock_receptions(id),
  FOREIGN KEY(raw_material_id) REFERENCES raw_materials(id)
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  raw_material_id INTEGER,
  movement_type TEXT NOT NULL,
  quantity REAL NOT NULL,
  stock_before REAL NOT NULL,
  stock_after REAL NOT NULL,
  reference_type TEXT,
  reference_id INTEGER,
  notes TEXT,
  created_by TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(raw_material_id) REFERENCES raw_materials(id)
);

CREATE TABLE IF NOT EXISTS stock_adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  raw_material_id INTEGER,
  quantity_delta REAL NOT NULL,
  reason TEXT NOT NULL,
  adjusted_by TEXT,
  adjusted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(raw_material_id) REFERENCES raw_materials(id)
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS finished_product_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  finished_product_id INTEGER,
  movement_type TEXT NOT NULL,
  quantity REAL NOT NULL,
  stock_before REAL NOT NULL,
  stock_after REAL NOT NULL,
  reference_type TEXT,
  reference_id INTEGER,
  notes TEXT,
  created_by TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(finished_product_id) REFERENCES finished_products(id)
);

CREATE TABLE IF NOT EXISTS drivers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  phone TEXT,
  car_details TEXT,
  is_active BOOLEAN DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  role TEXT,
  is_active BOOLEAN DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cash_days (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date DATE NOT NULL UNIQUE,
  opening_balance REAL NOT NULL DEFAULT 0,
  closing_balance REAL,
  is_closed BOOLEAN DEFAULT 0,
  closed_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cash_day_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cash_day_id INTEGER NOT NULL,
  event_type TEXT NOT NULL CHECK(event_type IN ('manual_close', 'automatic_close', 'reopen', 'report_prepared')),
  balance REAL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(cash_day_id) REFERENCES cash_days(id)
);

CREATE TABLE IF NOT EXISTS cash_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  cash_day_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  category TEXT NOT NULL,
  amount REAL NOT NULL,
  reference_id INTEGER,
  reference_name TEXT,
  notes TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(cash_day_id) REFERENCES cash_days(id)
);

CREATE TABLE IF NOT EXISTS cash_transaction_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transaction_id INTEGER NOT NULL,
  finished_product_id INTEGER NOT NULL,
  quantity REAL NOT NULL,
  unit_price REAL NOT NULL,
  FOREIGN KEY(transaction_id) REFERENCES cash_transactions(id),
  FOREIGN KEY(finished_product_id) REFERENCES finished_products(id)
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  supabase_client_id TEXT,
  is_one_off INTEGER NOT NULL DEFAULT 0 CHECK(is_one_off IN (0,1)),
  is_active BOOLEAN DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  cui TEXT,
  reg_com TEXT,
  address TEXT,
  phone TEXT,
  bank_account TEXT,
  bank_name TEXT,
  supabase_company_id TEXT,
  credit_balance REAL DEFAULT 0,
  is_one_off INTEGER NOT NULL DEFAULT 0 CHECK(is_one_off IN (0,1)),
  is_active BOOLEAN DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(client_id) REFERENCES clients(id)
);

CREATE TABLE IF NOT EXISTS stores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  address TEXT,
  postcode TEXT,
  phone TEXT,
  supabase_store_id TEXT,
  is_one_off INTEGER NOT NULL DEFAULT 0 CHECK(is_one_off IN (0,1)),
  is_active BOOLEAN DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(company_id) REFERENCES companies(id)
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  invoice_number TEXT NOT NULL UNIQUE,
  invoice_date DATE NOT NULL,
  total_amount REAL NOT NULL DEFAULT 0,
  vat_rate_percent INTEGER CHECK(vat_rate_percent IN (0,20)),
  vat_net_amount REAL CHECK(vat_net_amount >= 0),
  vat_amount REAL CHECK(vat_amount >= 0),
  paid_amount REAL NOT NULL DEFAULT 0,
  status TEXT DEFAULT 'unpaid',
  pdf_path TEXT,
  notes TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(store_id) REFERENCES stores(id)
);

CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL,
  product_name TEXT NOT NULL,
  product_name_ro TEXT,
  variant_label TEXT,
  unit TEXT,
  quantity REAL NOT NULL,
  unit_price REAL NOT NULL,
  total_price REAL NOT NULL,
  product_order INTEGER,
  FOREIGN KEY(invoice_id) REFERENCES invoices(id)
);

CREATE TABLE IF NOT EXISTS invoice_import_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL UNIQUE,
  source TEXT NOT NULL DEFAULT 'vrbaker',
  store_external_id TEXT NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  source_fingerprint TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(invoice_id) REFERENCES invoices(id) ON DELETE CASCADE,
  UNIQUE(source, store_external_id, period_start, period_end),
  CHECK(period_start <= period_end)
);

CREATE TABLE IF NOT EXISTS invoice_source_orders (
  batch_id INTEGER NOT NULL,
  external_order_id TEXT NOT NULL UNIQUE,
  external_updated_at TEXT NOT NULL,
  PRIMARY KEY(batch_id, external_order_id),
  FOREIGN KEY(batch_id) REFERENCES invoice_import_batches(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER,
  company_id INTEGER,
  invoice_id INTEGER,
  amount REAL NOT NULL,
  payment_date DATE NOT NULL,
  method TEXT NOT NULL,
  bank_name TEXT,
  notes TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(client_id) REFERENCES clients(id),
  FOREIGN KEY(company_id) REFERENCES companies(id),
  FOREIGN KEY(invoice_id) REFERENCES invoices(id)
);

CREATE TABLE IF NOT EXISTS cloud_products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supabase_product_id TEXT UNIQUE,
  name TEXT NOT NULL,
  name_ro TEXT,
  variant_label TEXT,
  unit TEXT,
  category TEXT,
  price_standard REAL DEFAULT 0,
  available BOOLEAN DEFAULT 1,
  display_order INTEGER,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- =========================================================================
-- INDEX-URI STRATEGICE PENTRU PERFORMANȚĂ EXTREMĂ ȘI SCALABILITATE (B-TREE)
-- =========================================================================
CREATE INDEX IF NOT EXISTS idx_raw_materials_supplier ON raw_materials(supplier_id);
CREATE INDEX IF NOT EXISTS idx_raw_materials_category ON raw_materials(category_id);
CREATE INDEX IF NOT EXISTS idx_finished_products_category ON finished_products(category_id);
CREATE INDEX IF NOT EXISTS idx_recipe_items_recipe ON recipe_items(recipe_id);
CREATE INDEX IF NOT EXISTS idx_recipe_items_raw_material ON recipe_items(raw_material_id);
CREATE INDEX IF NOT EXISTS idx_productions_day_created ON productions(production_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_created ON stock_movements(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_productions_product_date ON productions(finished_product_id, production_date);
CREATE INDEX IF NOT EXISTS idx_stock_movements_raw_material ON stock_movements(raw_material_id, created_at);
CREATE INDEX IF NOT EXISTS idx_finished_product_movements_fp ON finished_product_movements(finished_product_id, created_at);
CREATE INDEX IF NOT EXISTS idx_cash_transactions_day ON cash_transactions(cash_day_id);
CREATE INDEX IF NOT EXISTS idx_cash_created_julian ON cash_transactions(${cashCreatedJulian});
CREATE INDEX IF NOT EXISTS idx_cash_day_events_day ON cash_day_events(cash_day_id, created_at);
CREATE TABLE IF NOT EXISTS pastry_cash_events(
 seq INTEGER PRIMARY KEY AUTOINCREMENT, request TEXT NOT NULL UNIQUE, item INTEGER NOT NULL, product TEXT NOT NULL,
 kind TEXT NOT NULL, qty INTEGER NOT NULL, ref TEXT, sent INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS pastry_sku_stock(sku TEXT PRIMARY KEY, product TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pastry_weighted_skus(sku TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS pastry_invoice_stock(invoice INTEGER NOT NULL,product TEXT NOT NULL,qty INTEGER NOT NULL,PRIMARY KEY(invoice,product));
CREATE VIEW IF NOT EXISTS pastry_local_stock_map AS
 SELECT f.id,COALESCE(a.product,m.external_id) product FROM finished_products f
 LEFT JOIN pastry_sku_stock a ON a.sku=f.external_product_id LEFT JOIN pastry_managed_products m ON m.external_id=f.external_product_id
 WHERE a.product IS NOT NULL OR m.external_id IS NOT NULL;
DROP TRIGGER IF EXISTS pastry_credit_return;
CREATE TRIGGER pastry_credit_return AFTER INSERT ON finished_product_movements
 WHEN NEW.movement_type IN ('credit_note_return','credit_note_return_reversal','protected_registry_return','protected_registry_return_reversal')
 AND EXISTS(SELECT 1 FROM pastry_local_stock_map WHERE id=NEW.finished_product_id)
 BEGIN
 SELECT CASE WHEN NEW.quantity<>CAST(NEW.quantity AS INTEGER) THEN RAISE(ABORT,'Cantitate de patiserie nevalidă') END;
 INSERT INTO pastry_cash_events(request,item,product,kind,qty)
 SELECT lower(hex(randomblob(16))),NEW.id,COALESCE((SELECT w.sku FROM finished_products p JOIN pastry_weighted_skus w ON w.sku=p.external_product_id WHERE p.id=f.id),f.product),CASE WHEN NEW.movement_type LIKE '%reversal' THEN 'return_reversal' ELSE 'stock_return' END,NEW.quantity
 FROM pastry_local_stock_map f WHERE f.id=NEW.finished_product_id;
 END;
CREATE INDEX IF NOT EXISTS idx_finished_movement_reference ON finished_product_movements(reference_id, reference_type) WHERE reference_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pastry_sale_item ON pastry_cash_events(item, seq DESC) WHERE kind='cash_sale';
CREATE INDEX IF NOT EXISTS idx_pastry_return_ref ON pastry_cash_events(ref) WHERE ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pastry_latest ON pastry_daily_cache(updated DESC);
CREATE INDEX IF NOT EXISTS pastry_cash_pending ON pastry_cash_events(sent,seq);
DROP TRIGGER IF EXISTS pastry_cash_sale;
DROP TRIGGER IF EXISTS pastry_cash_sale_canonical;
CREATE TRIGGER pastry_cash_sale_canonical AFTER INSERT ON cash_transaction_items
 WHEN EXISTS(SELECT 1 FROM pastry_local_stock_map WHERE id=NEW.finished_product_id)
 BEGIN
 SELECT CASE WHEN NEW.quantity<>CAST(NEW.quantity AS INTEGER) OR NEW.quantity<=0 THEN RAISE(ABORT,'Cantitate de patiserie nevalidă') END;
 INSERT INTO pastry_cash_events(request,item,product,kind,qty)
 SELECT lower(hex(randomblob(16))),NEW.id,COALESCE((SELECT w.sku FROM finished_products p JOIN pastry_weighted_skus w ON w.sku=p.external_product_id WHERE p.id=f.id),f.product),'cash_sale',NEW.quantity FROM pastry_local_stock_map f WHERE f.id=NEW.finished_product_id;
 END;
CREATE TRIGGER IF NOT EXISTS pastry_cash_return BEFORE DELETE ON cash_transaction_items
 BEGIN
 INSERT INTO pastry_cash_events(request,item,product,kind,qty,ref)
 SELECT lower(hex(randomblob(16))),OLD.id,product,'cash_return',qty,request FROM pastry_cash_events e WHERE item=OLD.id AND kind='cash_sale' AND NOT EXISTS(SELECT 1 FROM pastry_cash_events r WHERE r.ref=e.request)
 ORDER BY seq DESC LIMIT 1;
 END;
CREATE INDEX IF NOT EXISTS idx_cash_transaction_items_tx ON cash_transaction_items(transaction_id);
CREATE INDEX IF NOT EXISTS idx_companies_supabase ON companies(supabase_company_id);
CREATE INDEX IF NOT EXISTS idx_companies_cui ON companies(cui);
CREATE INDEX IF NOT EXISTS idx_stores_company ON stores(company_id);
CREATE INDEX IF NOT EXISTS idx_stores_supabase ON stores(supabase_store_id);
CREATE INDEX IF NOT EXISTS idx_invoices_store_date ON invoices(store_id, invoice_date);
CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_import_period ON invoice_import_batches(period_start, period_end);
CREATE INDEX IF NOT EXISTS idx_invoice_source_batch ON invoice_source_orders(batch_id);
CREATE INDEX IF NOT EXISTS idx_payments_client ON payments(client_id);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_cloud_products_supabase ON cloud_products(supabase_product_id);
`;

export const seedData = `
INSERT OR IGNORE INTO categories (name, type) VALUES ('Făinuri', 'raw_material');
INSERT OR IGNORE INTO categories (name, type) VALUES ('Lactate & Ouă', 'raw_material');
INSERT OR IGNORE INTO categories (name, type) VALUES ('Zahăr & Diverse', 'raw_material');
INSERT OR IGNORE INTO categories (name, type) VALUES ('Ambalaje', 'raw_material');
INSERT OR IGNORE INTO categories (name, type) VALUES ('Patiserie Dulce', 'finished_product');
INSERT OR IGNORE INTO categories (name, type) VALUES ('Patiserie Sărată', 'finished_product');
`;
