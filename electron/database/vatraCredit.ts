import type Database from 'better-sqlite3';

export function installCreditTransfers(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS issuer_credit_transfers (
      source_entry_id INTEGER PRIMARY KEY REFERENCES company_credit_entries(id),
      target_entry_id INTEGER NOT NULL UNIQUE REFERENCES company_credit_entries(id),
      amount_pence INTEGER NOT NULL CHECK(amount_pence > 0),
      posted_on TEXT NOT NULL DEFAULT (date('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS manual_credit_transfers (
      operation_id TEXT NOT NULL,
      source_entry_id INTEGER NOT NULL REFERENCES company_credit_entries(id),
      target_entry_id INTEGER NOT NULL UNIQUE REFERENCES company_credit_entries(id),
      amount_pence INTEGER NOT NULL CHECK(amount_pence > 0),
      posted_on TEXT NOT NULL DEFAULT (date('now','localtime')),
      PRIMARY KEY(operation_id, source_entry_id)
    );
    CREATE INDEX IF NOT EXISTS manual_transfer_source ON manual_credit_transfers(source_entry_id);
    CREATE VIEW IF NOT EXISTS all_credit_transfers AS
      SELECT 'migration:' || target_entry_id operation_id, source_entry_id,target_entry_id,amount_pence,posted_on
      FROM issuer_credit_transfers
      UNION ALL SELECT operation_id,source_entry_id,target_entry_id,amount_pence,posted_on FROM manual_credit_transfers;
    CREATE TRIGGER IF NOT EXISTS protect_manual_credit
    BEFORE UPDATE OF status ON company_credit_entries
    WHEN NEW.status <> 'active' AND EXISTS (
      SELECT 1 FROM manual_credit_transfers WHERE source_entry_id = OLD.id OR target_entry_id = OLD.id
    )
    BEGIN SELECT RAISE(ABORT, 'Creditul a fost transferat. Sursa nu poate fi anulată.'); END;
    CREATE TRIGGER IF NOT EXISTS protect_transferred_credit
    BEFORE UPDATE OF status ON company_credit_entries
    WHEN NEW.status <> 'active' AND EXISTS (
      SELECT 1 FROM issuer_credit_transfers WHERE source_entry_id = OLD.id OR target_entry_id = OLD.id
    )
    BEGIN SELECT RAISE(ABORT, 'Creditul a fost transferat la Vatra. Sursa nu poate fi anulată.'); END;
  `);
}

// Called inside the one-time issuer switch transaction. Keep historical
// allocations on their source and give only the unspent part a new ledger ID.
export function transferGoodnessCredit(db: Database.Database, target: number) {
  const source = db.prepare("SELECT id FROM billing_issuers WHERE code='goodness'").pluck().get() as number;
  if (!source || source === target) throw Error('Emitenții transferului nu pot fi verificați.');
  const entries = db.prepare(`SELECT id, company_id, available_amount, original_amount FROM company_credit_entries
    WHERE issuer_id=? AND status='active' AND available_amount >= 0.005 ORDER BY created_at,id`).all(source) as
    Array<{id:number; company_id:number; available_amount:number; original_amount:number}>;
  const clear = db.prepare('UPDATE company_credit_entries SET available_amount=0 WHERE id=? AND available_amount=?');
  const insert = db.prepare(`INSERT INTO company_credit_entries(company_id,issuer_id,source_type,original_amount,available_amount)
    VALUES(?,?,'legacy',?,?)`);
  const link = db.prepare('INSERT INTO issuer_credit_transfers(source_entry_id,target_entry_id,amount_pence) VALUES(?,?,?)');
  const totals = new Map<number,number>();
  for (const row of entries) {
    const amount = Math.round(row.available_amount * 100);
    if (!Number.isSafeInteger(amount) || amount > Math.round(row.original_amount * 100)
      || Math.abs(row.available_amount * 100 - amount) > 0.00001 || clear.run(row.id,row.available_amount).changes !== 1)
      throw Error('Creditul disponibil nu poate fi verificat.');
    const id = insert.run(row.company_id,target,amount/100,amount/100).lastInsertRowid;
    link.run(row.id,id,amount);
    totals.set(row.company_id,(totals.get(row.company_id) || 0) + amount);
  }
  const balance = db.prepare(`SELECT COALESCE(SUM(ROUND(available_amount*100)),0) FROM company_credit_entries
    WHERE company_id=? AND issuer_id=? AND status='active'`).pluck();
  const cached = db.prepare('SELECT ROUND(balance*100) FROM company_issuer_credits WHERE company_id=? AND issuer_id=?').pluck();
  const save = db.prepare(`INSERT INTO company_issuer_credits(company_id,issuer_id,balance) VALUES(?,?,?)
    ON CONFLICT(company_id,issuer_id) DO UPDATE SET balance=excluded.balance,updated_at=CURRENT_TIMESTAMP`);
  for (const [company,amount] of totals) {
    const after = Number(balance.get(company,target));
    const before = Number(cached.get(company,target) || 0);
    if (amount !== cached.get(company,source) || after !== before + amount || balance.get(company,source) !== 0)
      throw Error('Soldurile pe emitent nu coincid cu evidența creditelor. Transfer anulat.');
    save.run(company,source,0);
    save.run(company,target,after/100);
    db.prepare("INSERT INTO billing_audit_events(event_type,issuer_id,company_id,details) VALUES('issuer_credit_transferred',?,?,?)")
      .run(target,company,JSON.stringify({fromIssuerId:source,amountPence:amount}));
  }
  if (db.prepare('SELECT 1 FROM company_issuer_credits WHERE issuer_id=? AND balance >= 0.005 LIMIT 1').get(source))
    throw Error('Există un sold fără sursă de credit. Transfer anulat.');
}
