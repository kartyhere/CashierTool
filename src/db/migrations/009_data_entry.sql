-- Data entry (0.22.0). Cash Desk records cash receipts and payments note by note; it no longer reconciles or locks anything.
-- Nothing is removed from the data: closed days, closed months, start counts, Tally checks, voucher versions and the audit log
-- all stay in their tables and can still be read. Only the database rules that refused changes are taken away:
--  * a closed month no longer refuses entries dated in it (the eight closed_month_* triggers);
--  * entry_numbers may be changed again (a deleted entry keeps its number, so the register still shows the gap).
-- Entries are still never removed from the file: Delete in Entries marks an entry deleted (entries.deleted = 1), which takes it
-- out of every total, balance and report, so the "never deleted" triggers stay as a safety net.
DROP TRIGGER IF EXISTS closed_month_no_insert;
DROP TRIGGER IF EXISTS closed_month_no_update;
DROP TRIGGER IF EXISTS closed_month_no_lines_in;
DROP TRIGGER IF EXISTS closed_month_no_lines_out;
DROP TRIGGER IF EXISTS closed_month_no_pieces;
DROP TRIGGER IF EXISTS closed_month_no_day_change;
DROP TRIGGER IF EXISTS closed_month_no_day_close;
DROP TRIGGER IF EXISTS entry_numbers_never_changed;
-- The Tally pop-up and the start count are gone; their settings are switched off so an older copy of the app opened on this data stays quiet too.
INSERT INTO settings (key, value) VALUES ('morning_check_on', '0') ON CONFLICT(key) DO UPDATE SET value = '0';
