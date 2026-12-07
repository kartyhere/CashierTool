-- Audit (0.16.0). Nothing in Cash Desk is ever deleted again:
--  * users: the role gains 'auditor' (sees everything, changes nothing). SQLite cannot change a CHECK, so the table is rebuilt
--    with every row and id kept (foreign keys are switched off for this one migration and checked afterwards).
--  * entries: a voucher serial number; a cancellation is a separate entry (reverses_id) that takes the amounts back out;
--    the cancelled entry is only marked (cancelled_at), never removed.
--  * entry_versions: every version of a voucher, so an edit can be compared with the original.
--  * month_closes: a closed month never reopens. Triggers refuse any change dated in it, whatever the app does.
--  * audit_log: each line carries a hash of the line before it, so a change made outside the app shows up.
CREATE TABLE users_new (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','cashier','auditor')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  can_edit INTEGER NOT NULL DEFAULT 1
);
INSERT INTO users_new (id, username, pass_hash, role, active, created_at, can_edit) SELECT id, username, pass_hash, role, active, created_at, can_edit FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;

ALTER TABLE entries ADD COLUMN serial TEXT;
ALTER TABLE entries ADD COLUMN reverses_id INTEGER REFERENCES entries(id);
ALTER TABLE entries ADD COLUMN cancelled_at TEXT;
CREATE UNIQUE INDEX entries_serial ON entries(serial) WHERE serial IS NOT NULL;
CREATE UNIQUE INDEX entries_reverses ON entries(reverses_id) WHERE reverses_id IS NOT NULL;

CREATE TABLE entry_versions (
  id INTEGER PRIMARY KEY,
  entry_id INTEGER NOT NULL REFERENCES entries(id),
  version INTEGER NOT NULL,
  at TEXT NOT NULL,
  user_id INTEGER,
  data_json TEXT NOT NULL,
  UNIQUE (entry_id, version)
);

CREATE TABLE month_closes (
  month TEXT PRIMARY KEY,
  closed_by INTEGER NOT NULL,
  closed_at TEXT NOT NULL,
  summary_json TEXT NOT NULL
);

ALTER TABLE audit_log ADD COLUMN hash TEXT;

CREATE TRIGGER entries_never_deleted BEFORE DELETE ON entries BEGIN SELECT RAISE(ABORT, 'Entries are never deleted.'); END;
CREATE TRIGGER pieces_never_deleted BEFORE DELETE ON entry_pieces BEGIN SELECT RAISE(ABORT, 'Entries are never deleted.'); END;
CREATE TRIGGER versions_never_changed BEFORE UPDATE ON entry_versions BEGIN SELECT RAISE(ABORT, 'Voucher versions are never changed.'); END;
CREATE TRIGGER versions_never_deleted BEFORE DELETE ON entry_versions BEGIN SELECT RAISE(ABORT, 'Voucher versions are never deleted.'); END;
CREATE TRIGGER month_close_never_reopened BEFORE DELETE ON month_closes BEGIN SELECT RAISE(ABORT, 'A closed month never reopens.'); END;
CREATE TRIGGER month_close_never_changed BEFORE UPDATE ON month_closes BEGIN SELECT RAISE(ABORT, 'A closed month never reopens.'); END;
CREATE TRIGGER audit_never_deleted BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'The audit log is never changed.'); END;
CREATE TRIGGER audit_never_changed BEFORE UPDATE ON audit_log WHEN OLD.hash IS NOT NULL BEGIN SELECT RAISE(ABORT, 'The audit log is never changed.'); END;

CREATE TRIGGER closed_month_no_insert BEFORE INSERT ON entries WHEN EXISTS (SELECT 1 FROM month_closes WHERE month = substr(NEW.day, 1, 7))
  BEGIN SELECT RAISE(ABORT, 'That month is closed.'); END;
CREATE TRIGGER closed_month_no_update BEFORE UPDATE OF day, type, cash_delta, balance_delta, bank_delta, voucher_amount, person_id, remark, deleted, parts_json, serial, reverses_id ON entries
  WHEN EXISTS (SELECT 1 FROM month_closes WHERE month = substr(OLD.day, 1, 7)) BEGIN SELECT RAISE(ABORT, 'That month is closed.'); END;
CREATE TRIGGER closed_month_no_lines_in BEFORE INSERT ON voucher_lines WHEN EXISTS (SELECT 1 FROM entries e JOIN month_closes m ON m.month = substr(e.day, 1, 7) WHERE e.id = NEW.entry_id)
  BEGIN SELECT RAISE(ABORT, 'That month is closed.'); END;
CREATE TRIGGER closed_month_no_lines_out BEFORE DELETE ON voucher_lines WHEN EXISTS (SELECT 1 FROM entries e JOIN month_closes m ON m.month = substr(e.day, 1, 7) WHERE e.id = OLD.entry_id)
  BEGIN SELECT RAISE(ABORT, 'That month is closed.'); END;
CREATE TRIGGER closed_month_no_pieces BEFORE INSERT ON entry_pieces WHEN EXISTS (SELECT 1 FROM entries e JOIN month_closes m ON m.month = substr(e.day, 1, 7) WHERE e.id = NEW.entry_id)
  BEGIN SELECT RAISE(ABORT, 'That month is closed.'); END;
CREATE TRIGGER closed_month_no_day_change BEFORE UPDATE ON day_closes WHEN EXISTS (SELECT 1 FROM month_closes WHERE month = substr(OLD.day, 1, 7))
  BEGIN SELECT RAISE(ABORT, 'That month is closed.'); END;
CREATE TRIGGER closed_month_no_day_close BEFORE INSERT ON day_closes WHEN EXISTS (SELECT 1 FROM month_closes WHERE month = substr(NEW.day, 1, 7))
  BEGIN SELECT RAISE(ABORT, 'That month is closed.'); END;
