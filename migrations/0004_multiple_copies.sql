-- Multiple copies of the same title.
--
-- A library can own several copies of one book. They stay a SINGLE row here
-- (one title, one set of tags/shelves/notes) with a copy count, rather than
-- becoming duplicate rows that would clutter the shelves and split a book's
-- history in two.
--
-- Which copies are out is derived from checkout_history: every open loan (one
-- with returned_at still NULL) is one copy in someone's hands. So:
--
--   checked out = open loans
--   available   = copies - open loans
--
-- That makes several people holding copies at the same time work naturally,
-- which the old single borrower/due_at pair on `books` could not express.
-- Those columns remain as a summary of the most recent loan.

ALTER TABLE books ADD COLUMN copies INTEGER NOT NULL DEFAULT 1;

-- Each loan needs its own due date now that copies of one title can be out to
-- different people with different return dates.
ALTER TABLE checkout_history ADD COLUMN due_at TEXT;

-- Backfill: every existing loan inherits the due date recorded on its book.
UPDATE checkout_history
SET due_at = (SELECT b.due_at FROM books b WHERE b.id = checkout_history.book_id)
WHERE returned_at IS NULL AND due_at IS NULL;
