-- Categories, and reading-level fields.
--
-- categories: the raw subject/category list the lookup APIs return (Google
-- Books' `categories`, Open Library's `subjects`), stored comma-joined. This
-- is reference data straight from the source and is NOT user-editable — the
-- existing `genre` column stays as the user's own editable label.
--
-- lexile / grade_level: reading-level fields. Lexile is text rather than a
-- number because real measures carry prefixes ("AD740L", "BR200L", "HL450L"),
-- and grade level is text so it can hold a band ("4-6", "K-2") as well as a
-- single grade. Both are user-editable; grade_level may be pre-filled with a
-- suggestion derived from the categories above.

ALTER TABLE books ADD COLUMN categories TEXT;
ALTER TABLE books ADD COLUMN lexile TEXT;
ALTER TABLE books ADD COLUMN grade_level TEXT;
