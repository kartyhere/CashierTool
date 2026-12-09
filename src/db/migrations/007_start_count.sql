-- Start count (0.17.0). The regular cashier also pays and receives cash that never goes through Cash Desk, so each time the
-- app's user takes over the desk the drawer is counted first. Before the cut-off (12:00 by default) it is a full day: the count
-- is the day's opening. After it, a half day from the cash the cashier left. The difference between the books and the count is
-- recorded as a count_adjust entry flagged 'outside_start' (changes made outside Cash Desk), never as the user's shortage.
CREATE TABLE stints (
  id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('full','half')),
  started_at TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  counted_json TEXT NOT NULL,
  expected_json TEXT NOT NULL,
  adjust_id INTEGER REFERENCES entries(id),
  ended_at TEXT,
  end_json TEXT
);
CREATE INDEX stints_day ON stints(day);
CREATE TRIGGER stints_never_deleted BEFORE DELETE ON stints BEGIN SELECT RAISE(ABORT, 'Start counts are never deleted.'); END;
