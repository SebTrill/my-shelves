-- Initial schema for My Shelves on Cloudflare D1.
-- This is the consolidated "final" shape of the schema (the Node/better-sqlite3
-- version of this app grew these columns one ALTER TABLE at a time over several
-- releases — a fresh D1 database doesn't need that history, just the end state).

CREATE TABLE IF NOT EXISTS libraries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '📚',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  isbn TEXT UNIQUE NOT NULL,
  title TEXT,
  authors TEXT,
  publisher TEXT,
  published_date TEXT,
  page_count INTEGER,
  description TEXT,
  cover_url TEXT,
  source TEXT,
  added_at TEXT DEFAULT (datetime('now')),
  status TEXT NOT NULL DEFAULT 'available',
  borrower TEXT,
  checked_out_at TEXT,
  due_at TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  reading_status TEXT NOT NULL DEFAULT 'unread',
  reading_started_at TEXT,
  rating INTEGER,
  notes TEXT,
  genre TEXT,
  fiction_type TEXT,
  library TEXT NOT NULL DEFAULT 'personal'
);

CREATE TABLE IF NOT EXISTS shelves (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE,
  library TEXT NOT NULL DEFAULT 'personal',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(name, library)
);

CREATE TABLE IF NOT EXISTS book_shelves (
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  shelf_id INTEGER NOT NULL REFERENCES shelves(id) ON DELETE CASCADE,
  PRIMARY KEY (book_id, shelf_id)
);

CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE,
  library TEXT NOT NULL DEFAULT 'personal',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(name, library)
);

CREATE TABLE IF NOT EXISTS book_tags (
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (book_id, tag_id)
);

CREATE TABLE IF NOT EXISTS reading_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  duration_days INTEGER NOT NULL
);

-- Every time a book is checked out, one row here — closed out (returned_at
-- set) on return. Source of truth for "who has borrowed this book, and when."
CREATE TABLE IF NOT EXISTS checkout_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  borrower TEXT NOT NULL,
  checked_out_at TEXT NOT NULL,
  returned_at TEXT,
  notes TEXT,
  rating INTEGER
);

-- Seed the two libraries the app used to hardcode, so 'personal'/'school'
-- keep resolving as real libraries.
INSERT INTO libraries (slug, name, icon, sort_order)
SELECT 'personal', 'Personal', '📚', 0
WHERE NOT EXISTS (SELECT 1 FROM libraries WHERE slug = 'personal');

INSERT INTO libraries (slug, name, icon, sort_order)
SELECT 'school', 'School', '🏫', 1
WHERE NOT EXISTS (SELECT 1 FROM libraries WHERE slug = 'school');
