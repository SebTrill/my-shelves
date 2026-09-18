-- What a book looks like on the shelf.
--
-- height_cm: the physical height of the volume, as the lookup APIs report it
-- (Google Books' volumeInfo.dimensions.height, Open Library's edition
-- physical_dimensions). Stored in centimetres whatever unit the source used.
-- The shelf view draws a spine this tall when the number is there, so a
-- picture book stands over a mass-market paperback the way it does in life.
-- Books with no measurement keep the old stable-hash height.
--
-- cover_color: the average colour of the cover image, as "#rrggbb". Computed
-- once in the browser the first time a book is drawn on a shelf (the cover is
-- read back through /api/books/:id/cover, which is same-origin, so the canvas
-- is not tainted) and then written here so every device and every later visit
-- uses the same binding. Books with no cover fall back to one of the six
-- binding cloths, picked from the book's own ISBN.

ALTER TABLE books ADD COLUMN height_cm REAL;
ALTER TABLE books ADD COLUMN cover_color TEXT;
