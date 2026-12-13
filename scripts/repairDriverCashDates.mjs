import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import Database from 'better-sqlite3';
import { verifyDatabaseFile } from '../electron/database/databaseValidation.ts';
import { applyDriverCashDateRepair, previewDriverCashDateRepair } from '../electron/database/driverCashDateRepair.ts';

const usage = 'node scripts/repairDriverCashDates.mjs <cale SQLite> <data din casă> <data încasării> [--apply <fingerprint>]';

async function createVerifiedBackup(db, databasePath, preview) {
  const directory = mkdtempSync(join(dirname(databasePath), '.driver-cash-repair-'));
  const backupPath = join(directory, 'bazadedate.db');
  try {
    await db.backup(backupPath);
    verifyDatabaseFile(backupPath);
    const backup = new Database(backupPath, { readonly: true, fileMustExist: true });
    try {
      const copied = previewDriverCashDateRepair(backup, preview.sourceDate, preview.collectionDate);
      if (copied.fingerprint !== preview.fingerprint) throw new Error('Copia SQLite nu corespunde previzualizării.');
    } finally {
      backup.close();
    }
    return backupPath;
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { apply: { type: 'string' }, help: { type: 'boolean' } },
  });
  if (values.help) {
    console.log(`${usage}\nDeschide baza în mod citire pentru previzualizare. Aplicarea verifică amprenta și salvează un backup SQLite.`);
    return;
  }
  if (positionals.length !== 3) throw new Error(usage);

  const [inputPath, sourceDate, collectionDate] = positionals;
  const databasePath = realpathSync(inputPath);
  const applying = values.apply !== undefined;
  const db = new Database(databasePath, { readonly: !applying, fileMustExist: true });
  try {
    const preview = previewDriverCashDateRepair(db, sourceDate, collectionDate);
    if (!applying) {
      console.log(JSON.stringify(preview, null, 2));
      return;
    }
    if (values.apply !== preview.fingerprint) throw new Error('Amprenta nu corespunde. Rulează din nou previzualizarea.');
    if (!preview.transactions.length) {
      console.log(JSON.stringify({ moved: 0, ...preview }, null, 2));
      return;
    }

    const dataVersion = db.pragma('data_version', { simple: true });
    const backupPath = await createVerifiedBackup(db, databasePath, preview);
    try {
      const result = db.transaction(() => {
        if (db.pragma('data_version', { simple: true }) !== dataVersion) {
          throw new Error('Baza de date s-a schimbat în timpul copiei. Rulează din nou previzualizarea.');
        }
        return applyDriverCashDateRepair(db, sourceDate, collectionDate, values.apply);
      }).immediate();
      console.log(JSON.stringify({ moved: result.transactions.length, backupPath, ...result }, null, 2));
    } catch (error) {
      console.error(`Backup verificat disponibil în ${backupPath}`);
      throw error;
    }
  } finally {
    db.close();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
