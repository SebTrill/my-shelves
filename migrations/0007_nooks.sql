-- Book nooks.
--
-- Two tables, and the split between them is the whole design:
--
--   nook_models      the catalogue. One row per .glb in R2. Global — a nook
--                    that exists is available in every library, because the
--                    model is a thing you own, not a thing a library owns.
--
--   nook_placements  where one has been put. Belongs to a library, and holds
--                    a *place in the book order* rather than a shelf and a
--                    slot. The boards in the bookcase are drawn, not stored:
--                    how many there are changes with the width of the window.
--                    So "after the twelfth book" survives a resize and a
--                    re-sort; "board 2, slot 5" would not.
--
-- No model file is named anywhere but here. `object_key` is the path inside
-- the bucket; the web version is assumed to be the same name under web/, and
-- nothing outside tools/bake-nooks.mjs ever writes to the bucket.

CREATE TABLE IF NOT EXISTS nook_models (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  slug        TEXT NOT NULL UNIQUE,          -- 'bookstore_2_nook'
  name        TEXT NOT NULL,                 -- 'Soul Bookstore'
  object_key  TEXT NOT NULL,                 -- '3d-models/bookstore_2_nook.glb'
  -- width / height of the mesh itself. The nook is always drawn to the full
  -- height of the shelf opening, so this is what decides how much board it
  -- takes up. Measured off the model by the bake script, never guessed.
  aspect      REAL NOT NULL,
  -- the colour of the lamp that comes on inside it when you reach for it
  glow        TEXT NOT NULL DEFAULT '#ffd79a',
  -- bytes, for the progress bar on the full-size view
  master_bytes INTEGER,
  web_bytes    INTEGER,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS nook_placements (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  library     TEXT NOT NULL DEFAULT 'personal',
  model_id    INTEGER NOT NULL REFERENCES nook_models(id) ON DELETE CASCADE,
  -- how many books stand to the left of it in the library's default order.
  -- 0 puts it at the very front of the case.
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_nook_placements_library
  ON nook_placements (library, position);

-- The eight that are in the bucket already. Adding a ninth is a row here and
-- a file there; `npm run nooks:bake` prints the INSERT for you.
INSERT OR IGNORE INTO nook_models (slug, name, object_key, aspect, glow, sort_order) VALUES
  ('bookstore_2_nook',  'Soul Bookstore',   '3d-models/bookstore_2_nook.glb',  0.626, '#ffd79a', 1),
  ('bookstore_3_nook',  'Shakespeare & Co', '3d-models/bookstore_3_nook.glb',  0.529, '#ffe6c0', 2),
  ('library_1_nook',    'The Old Library',  '3d-models/library_1_nook.glb',    0.837, '#ffdca8', 3),
  ('greenhouse_1_nook', 'Garden House',     '3d-models/greenhouse_1_nook.glb', 0.565, '#dff0d8', 4),
  ('alleyway_1_nook',   'Lantern Alley',    '3d-models/alleyway_1_nook.glb',   0.505, '#ffb27a', 5),
  ('alleyway_2_nook',   'Blossom Alley',    '3d-models/alleyway_2_nook.glb',   0.522, '#ffd2d8', 6),
  ('train_car_nook',    'The Reading Car',  '3d-models/train_car_nook.glb',    0.686, '#ffcf8a', 7),
  ('bookstore_1_nook',  'The Rotunda',      '3d-models/bookstore_1_nook.glb',  1.298, '#ffd79a', 8);
