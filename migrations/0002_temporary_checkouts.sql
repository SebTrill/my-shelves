-- Temporary ("today only") checkouts.
--
-- A standard checkout is an open-ended loan with an optional due date. A
-- temporary checkout is for a book being used for the day — it's due back
-- today at a specific time, so it needs a clock time alongside the date, and
-- it's tracked separately from long-term loans in the borrowing analytics.
--
-- Both live in the same columns as before (status/borrower/checked_out_at/
-- due_at); these two columns just record which kind of loan it is and, for a
-- temporary one, what time it's due back.

ALTER TABLE books ADD COLUMN checkout_kind TEXT;
ALTER TABLE books ADD COLUMN due_time TEXT;

-- The same distinction on the historical record, so returned loans stay
-- attributable to the right kind in the stats. Existing rows predate the
-- feature and are all long-term loans.
ALTER TABLE checkout_history ADD COLUMN checkout_kind TEXT NOT NULL DEFAULT 'standard';
ALTER TABLE checkout_history ADD COLUMN due_time TEXT;
