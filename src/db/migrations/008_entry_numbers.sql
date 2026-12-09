-- Every number an entry carries (0.21.0). An entry with several vouchers (parts) gets one payment voucher number per voucher;
-- other numbered entries have one. entries.serial keeps the first number. Existing numbers are copied over as they are.
CREATE TABLE entry_numbers (
  serial TEXT PRIMARY KEY,
  entry_id INTEGER NOT NULL REFERENCES entries(id),
  part INTEGER NOT NULL DEFAULT 1,
  amount INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX entry_numbers_entry ON entry_numbers(entry_id);
INSERT INTO entry_numbers (serial, entry_id, part, amount)
  SELECT serial, id, 1, CASE WHEN type = 'voucher' THEN COALESCE(voucher_amount, 0) ELSE ABS(cash_delta) END FROM entries WHERE serial IS NOT NULL;
CREATE TRIGGER entry_numbers_never_deleted BEFORE DELETE ON entry_numbers BEGIN SELECT RAISE(ABORT, 'Numbers are never deleted.'); END;
CREATE TRIGGER entry_numbers_never_changed BEFORE UPDATE ON entry_numbers BEGIN SELECT RAISE(ABORT, 'Numbers are never changed.'); END;
