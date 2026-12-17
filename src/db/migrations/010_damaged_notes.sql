-- Damaged notes (0.26.0). Torn or soiled notes that the cashier keeps aside are still part of the cash balance, but they are
-- not in the drawer: they are never paid out, deposited or suggested. Each change to them is an entry (type count_adjust,
-- flag 'damaged') whose cash_delta is the change in their value, and whose notes go in this table instead of entry_pieces.
-- An exchange (damaged notes swapped for good ones) has damaged pieces going out here and the same notes into entry_pieces.
CREATE TABLE damaged_pieces (
  entry_id INTEGER NOT NULL REFERENCES entries(id),
  denom_id TEXT NOT NULL REFERENCES denominations(id),
  qty INTEGER NOT NULL,                         -- signed: + kept aside, - taken out
  PRIMARY KEY (entry_id, denom_id)
);
CREATE INDEX idx_damaged_pieces_entry ON damaged_pieces(entry_id);
CREATE TRIGGER damaged_pieces_never_deleted BEFORE DELETE ON damaged_pieces BEGIN SELECT RAISE(ABORT, 'Entries are never deleted.'); END;
