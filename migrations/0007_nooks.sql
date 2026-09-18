-- 0007_nooks.sql — book nooks.
--
-- NOTE ON FORMATTING: there are deliberately no comments inside the statements
-- below. An earlier version commented each column, and at least one SQL runner
-- (the D1 dashboard console) swallowed the line following a comment, producing
-- a nook_placements with no `position` column and a CREATE INDEX that then
-- failed with "no such column: position". The commentary lives here instead,
-- and `position` is quoted throughout: SQLite does not reserve it, but ANSI SQL
-- and MySQL do, and at least one console parses with a generic dialect.
--
-- nook_models      the catalogue. One row per .glb in R2. Global — a nook that
--                  exists is available in every library, because the model is
--                  a thing you own, not a thing a library owns.
--                    object_key   the path inside the bucket. The shelf version
--                                 is the same name under web/, a rule rather
--                                 than a second column to keep in step.
--                    aspect       the mesh's own width / height. A nook is
--                                 always drawn to the full height of the shelf
--                                 opening, so this decides how much board it
--                                 takes. Measured by the bake script.
--                    glow         the lamp that comes on inside it on hover.
--                    master_bytes for the progress bar on the full-size view.
--
-- nook_placements  where one has been put. Belongs to a library, and holds a
--                  place in the BOOK ORDER rather than a shelf and a slot: the
--                  boards are drawn, not stored, so how many there are changes
--                  with the width of the window. "After the twelfth book"
--                  survives a resize; "board 2, slot 5" would not.
--                    position     how many books stand to its left. 0 puts it
--                                 at the very front of the case.

CREATE TABLE IF NOT EXISTS nook_models (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  object_key  TEXT NOT NULL,

  aspect      REAL NOT NULL,

  glow        TEXT NOT NULL DEFAULT '#ffd79a',

  master_bytes INTEGER,
  web_bytes    INTEGER,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS nook_placements (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  library     TEXT NOT NULL DEFAULT 'personal',
  model_id    INTEGER NOT NULL REFERENCES nook_models(id) ON DELETE CASCADE,

  "position"  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_nook_placements_library
  ON nook_placements (library, "position");

INSERT OR IGNORE INTO nook_models (slug, name, object_key, aspect, glow, sort_order) VALUES
  ('bookstore_2_nook',  'Soul Bookstore',   '3d-models/bookstore_2_nook.glb',  0.626, '#ffd79a', 1),
  ('bookstore_3_nook',  'Shakespeare & Co', '3d-models/bookstore_3_nook.glb',  0.529, '#ffe6c0', 2),
  ('library_1_nook',    'The Old Library',  '3d-models/library_1_nook.glb',    0.837, '#ffdca8', 3),
  ('greenhouse_1_nook', 'Garden House',     '3d-models/greenhouse_1_nook.glb', 0.565, '#dff0d8', 4),
  ('alleyway_1_nook',   'Lantern Alley',    '3d-models/alleyway_1_nook.glb',   0.505, '#ffb27a', 5),
  ('alleyway_2_nook',   'Blossom Alley',    '3d-models/alleyway_2_nook.glb',   0.522, '#ffd2d8', 6),
  ('train_car_nook',    'The Reading Car',  '3d-models/train_car_nook.glb',    0.686, '#ffcf8a', 7),
  ('bookstore_1_nook',  'The Rotunda',      '3d-models/bookstore_1_nook.glb',  1.298, '#ffd79a', 8);
