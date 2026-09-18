-- Class hours.
--
-- A school library lends a book for one period, not for a day: "back by the
-- end of 3rd hour". The bell schedule is a property of the library, not of the
-- loan, so it lives in its own table and the loan only records WHICH hour was
-- picked. The server then resolves that to a clock time at checkout, which is
-- why a schedule can be corrected later without rewriting old loans.
--
-- ends_at is when the hour finishes — the moment the book is due back — stored
-- as 24-hour "HH:MM". A library with no rows here has no schedule set up yet;
-- the API answers with a plain 8-period default in that case and writes
-- nothing, so nobody gets a schedule they didn't ask for.

CREATE TABLE IF NOT EXISTS class_hours (
  library TEXT NOT NULL,
  hour INTEGER NOT NULL,
  ends_at TEXT NOT NULL,
  PRIMARY KEY (library, hour)
);

-- Which class hour a loan is due back at, when one was chosen. NULL for every
-- loan that isn't tied to a period, which is all of them until now.
ALTER TABLE checkout_history ADD COLUMN class_hour INTEGER;
ALTER TABLE books ADD COLUMN class_hour INTEGER;
