'use strict';
// Schema versions. Migration 1 is the baseline (schema.sql). Every later change is a NEW file in
// src/db/migrations/ added to the list below, applied in order, each inside one transaction.
// Never edit a migration that has shipped. A database written by a newer app is refused, not opened.
const fs = require('node:fs');
const path = require('node:path');

const MIGRATIONS = [
  { version: 1, name: 'baseline schema', file: 'schema.sql' },
  { version: 2, name: 'starter lists', file: 'migrations/002_seed_lists.sql' },
  { version: 3, name: 'entry flag', file: 'migrations/003_entry_flag.sql' },
  { version: 4, name: 'voucher splits and edit permission', file: 'migrations/004_voucher_splits.sql' },
  { version: 5, name: 'party codes', file: 'migrations/005_party_codes.sql' },
  { version: 6, name: 'audit: no deletes, auditor role, serials, versions, month close', file: 'migrations/006_audit.sql', foreignKeysOff: true },
  { version: 7, name: 'start count: full day or half day', file: 'migrations/007_start_count.sql' },
  { version: 8, name: 'one number per voucher', file: 'migrations/008_entry_numbers.sql' },
  { version: 9, name: 'data entry: no locks, no reconciliation', file: 'migrations/009_data_entry.sql' },
  { version: 10, name: 'damaged notes kept aside', file: 'migrations/010_damaged_notes.sql' },
];

const LATEST = MIGRATIONS[MIGRATIONS.length - 1].version;

function currentVersion(db) {
  const table = db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name='migrations'");
  if (!table.length) return 0;
  const rows = db.exec('SELECT MAX(version) FROM migrations');
  const value = rows.length ? rows[0].values[0][0] : 0;
  return Number(value) || 0;
}

function sqlFor(migration) {
  return fs.readFileSync(path.join(__dirname, migration.file), 'utf8');
}

// Returns the list of versions that were applied (empty when the database was already current).
function migrate(db, { now = () => new Date() } = {}) {
  const from = currentVersion(db);
  if (from > LATEST) {
    throw new Error('This data was written by a newer version of Cash Desk. Update the app. Nothing was changed.');
  }
  const applied = [];
  for (const migration of MIGRATIONS) {
    if (migration.version <= from) continue;
    // A table rebuild needs foreign keys off (they cannot be switched inside a transaction); they are checked before commit.
    if (migration.foreignKeysOff) db.run('PRAGMA foreign_keys = OFF');
    db.run('BEGIN');
    try {
      db.exec(sqlFor(migration));
      if (migration.foreignKeysOff) {
        const bad = db.exec('PRAGMA foreign_key_check');
        if (bad.length && bad[0].values.length) throw new Error('a link between tables would break');
      }
      db.run('INSERT INTO migrations (version, applied_at) VALUES (?, ?)', [migration.version, now().toISOString()]);
      db.run('COMMIT');
    } catch (error) {
      try { db.run('ROLLBACK'); } catch { /* nothing open */ }
      throw new Error(`Database upgrade to version ${migration.version} failed: ${error.message}`);
    } finally {
      if (migration.foreignKeysOff) db.run('PRAGMA foreign_keys = ON');
    }
    applied.push(migration.version);
  }
  return applied;
}

module.exports = { migrate, currentVersion, LATEST, MIGRATIONS };
