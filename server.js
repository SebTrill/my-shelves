// Personal Library Barcode Scanner — server.js
// Express + SQLite backend. Serves the frontend and exposes a small API
// for scanning ISBN barcodes, looking up book metadata, and storing a
// library collection. Libraries are dynamic (not just "personal"/"school")
// — each has its own books, shelves, tags, and reading stats.

const path = require('path');
const express = require('express');
const Database = require('better-sqlite3');

const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, 'library.db');

const app = express();
app.use(express.json({ limit: '8mb' })); // covers can be data: URLs

// ---------- Pages (clean URLs for the multi-page site) ----------
const PUBLIC_DIR = path.join(__dirname, 'public');
app.get('/', (req, res) => res.redirect('/home'));
app.get('/home', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'home.html')));
app.get('/libraries', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'libraries.html')));
app.get('/library/:slug', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'library.html')));
app.get('/shelf/:id', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'shelf.html')));
app.get('/checkout', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'checkout.html')));
// "Add a Book" is no longer a standalone top-level page — it's a tab inside
// a specific library's page now, since a library has to be picked first.
// Anyone hitting the old bare /add link (a bookmark, etc.) lands on the
// library gallery to pick where they're adding to.
app.get('/add', (req, res) => res.redirect('/libraries'));
// Legacy routes from before "Libraries" was a single page with a library
// picker, kept as friendly redirects so old bookmarks/links still work.
app.get('/personal', (req, res) => res.redirect('/library/personal'));
app.get('/school', (req, res) => res.redirect('/library/school'));
app.get('/personal/shelf/:id', (req, res) => res.redirect(`/shelf/${req.params.id}?lib=personal`));
app.get('/school/shelf/:id', (req, res) => res.redirect(`/shelf/${req.params.id}?lib=school`));
app.get('/library', (req, res) => res.redirect('/libraries'));
app.get('/stats', (req, res) => res.redirect('/libraries'));

app.use(express.static(PUBLIC_DIR));

// ---------- Database setup ----------
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

db.exec(`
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
    library TEXT NOT NULL DEFAULT 'personal'
  );

  CREATE TABLE IF NOT EXISTS class_hours (
    library TEXT NOT NULL,
    hour INTEGER NOT NULL,
    ends_at TEXT NOT NULL,
    PRIMARY KEY (library, hour)
  );

  -- Book nooks. The catalogue is global — a model you own is available in
  -- every library — while a placement belongs to one library and holds a
  -- *place in the book order* rather than a shelf and a slot. The boards in
  -- the bookcase are drawn, not stored: how many there are changes with the
  -- width of the window, so "after the twelfth book" survives a resize and a
  -- re-sort where "board 2, slot 5" would not.
  CREATE TABLE IF NOT EXISTS nook_models (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    object_key TEXT NOT NULL,
    aspect REAL NOT NULL,
    glow TEXT NOT NULL DEFAULT '#ffd79a',
    master_bytes INTEGER,
    web_bytes INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS nook_placements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    library TEXT NOT NULL DEFAULT 'personal',
    model_id INTEGER NOT NULL REFERENCES nook_models(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_nook_placements_library
    ON nook_placements (library, position);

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
  -- set) on return. This is the source of truth for "who has borrowed this
  -- book, and when" (books.borrower/checked_out_at only reflect the CURRENT
  -- loan, if any). Borrowers can also leave their own notes + rating for the
  -- read, separate from the owner's own notes/rating on the book itself.
  CREATE TABLE IF NOT EXISTS checkout_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    borrower TEXT NOT NULL,
    checked_out_at TEXT NOT NULL,
    returned_at TEXT,
    notes TEXT,
    rating INTEGER
  );
`);

// Seed the two libraries that used to be hardcoded, so existing data (which
// used the literal strings 'personal'/'school' in books.library etc.) keeps
// resolving correctly once libraries become a real, addable list.
// The eight nooks already in the bucket. Same rows migration 0007 puts into
// D1 — this is the local-SQLite half, since server.js builds its own schema.
[
  ['bookstore_2_nook',  'Soul Bookstore',   0.626, '#ffd79a', 1],
  ['bookstore_3_nook',  'Shakespeare & Co', 0.529, '#ffe6c0', 2],
  ['library_1_nook',    'The Old Library',  0.837, '#ffdca8', 3],
  ['greenhouse_1_nook', 'Garden House',     0.565, '#dff0d8', 4],
  ['alleyway_1_nook',   'Lantern Alley',    0.505, '#ffb27a', 5],
  ['alleyway_2_nook',   'Blossom Alley',    0.522, '#ffd2d8', 6],
  ['train_car_nook',    'The Reading Car',  0.686, '#ffcf8a', 7],
  ['bookstore_1_nook',  'The Rotunda',      1.298, '#ffd79a', 8]
].forEach(([slug, name, aspect, glow, order]) => {
  db.prepare(
    `INSERT OR IGNORE INTO nook_models (slug, name, object_key, aspect, glow, sort_order)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(slug, name, `3d-models/${slug}.glb`, aspect, glow, order);
});

const libraryCountRow = db.prepare('SELECT COUNT(*) AS n FROM libraries').get();
if (libraryCountRow.n === 0) {
  const seedLibraryStmt = db.prepare('INSERT INTO libraries (slug, name, icon, sort_order) VALUES (?, ?, ?, ?)');
  seedLibraryStmt.run('personal', 'Personal', '📚', 0);
  seedLibraryStmt.run('school', 'School', '🏫', 1);
}

// Migrate shelves/tags tables that predate the two-library split — they used
// to have a single globally-unique `name`; now it's unique per (name, library).
// SQLite can't alter a UNIQUE constraint in place, so rebuild the table.
//
// Gotcha: book_shelves/book_tags hold FOREIGN KEY (shelf_id) REFERENCES
// shelves(id) / (tag_id) REFERENCES tags(id). By default SQLite's
// `ALTER TABLE ... RENAME TO` auto-rewrites those *other* tables' stored
// FK clauses to point at the new `_old` name — so once we DROP TABLE
// shelves_old, book_shelves is left with a dangling "REFERENCES
// shelves_old(id)" that SQLite only notices (as a baffling "no such
// table: main.shelves_old") the next time it has to reparse the schema,
// which can be an unrelated statement far below this block. Since we
// recreate the table under its original name anyway, we don't want that
// rewrite at all — `legacy_alter_table = ON` turns it off.
db.pragma('foreign_keys = OFF');
db.pragma('legacy_alter_table = ON');
for (const [table, columnsSql, copyCols] of [
  [
    'shelves',
    `id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE, library TEXT NOT NULL DEFAULT 'personal', created_at TEXT DEFAULT (datetime('now')), UNIQUE(name, library)`,
    'id, name, created_at',
  ],
  [
    'tags',
    `id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE, library TEXT NOT NULL DEFAULT 'personal', created_at TEXT DEFAULT (datetime('now')), UNIQUE(name, library)`,
    'id, name, created_at',
  ],
]) {
  const info = db.prepare(`PRAGMA table_info(${table})`).all();
  if (info.length && !info.some((c) => c.name === 'library')) {
    db.exec(`
      ALTER TABLE ${table} RENAME TO ${table}_old;
      CREATE TABLE ${table} (${columnsSql});
      INSERT INTO ${table} (${copyCols}, library) SELECT ${copyCols}, 'personal' FROM ${table}_old;
      DROP TABLE ${table}_old;
    `);
  }
}
db.pragma('legacy_alter_table = OFF');
db.pragma('foreign_keys = ON');

// Migration for databases created before checkout/read/shelves/tags/reading
// stats/library support existed.
const existingColumns = new Set(db.prepare('PRAGMA table_info(books)').all().map((c) => c.name));
for (const [col, def] of Object.entries({
  status: "TEXT NOT NULL DEFAULT 'available'",
  borrower: 'TEXT',
  checked_out_at: 'TEXT',
  due_at: 'TEXT',
  is_read: 'INTEGER NOT NULL DEFAULT 0',
  reading_status: "TEXT NOT NULL DEFAULT 'unread'",
  reading_started_at: 'TEXT',
  rating: 'INTEGER',
  notes: 'TEXT',
  genre: 'TEXT',
  fiction_type: 'TEXT',
  library: "TEXT NOT NULL DEFAULT 'personal'",
  // Which kind of loan the book is currently out on: 'standard' (open-ended)
  // or 'temporary' (due back today at due_time). See migrations/0002.
  checkout_kind: 'TEXT',
  due_time: 'TEXT',
  // Reference categories from the lookup APIs (not user-editable) plus the
  // user-editable reading-level fields. See migrations/0003.
  categories: 'TEXT',
  lexile: 'TEXT',
  grade_level: 'TEXT',
  // How many copies of this title the library owns. See migrations/0004.
  copies: 'INTEGER NOT NULL DEFAULT 1',
  // What the volume looks like on a shelf: its real height, and the average
  // colour of its cover art. See migrations/0005.
  height_cm: 'REAL',
  cover_color: 'TEXT',
  // Which class hour the current loan is due back at. See migrations/0006.
  class_hour: 'INTEGER',
})) {
  if (!existingColumns.has(col)) {
    db.exec(`ALTER TABLE books ADD COLUMN ${col} ${def}`);
  }
}

// Same distinction on the historical record, so returned loans stay
// attributable to the right kind in the borrowing stats.
const historyColumns = new Set(db.prepare('PRAGMA table_info(checkout_history)').all().map((c) => c.name));
for (const [col, def] of Object.entries({
  checkout_kind: "TEXT NOT NULL DEFAULT 'standard'",
  due_time: 'TEXT',
  // Per-loan due date: copies of one title can be out to different people
  // with different return dates.
  due_at: 'TEXT',
  // Which class hour this loan was due back at, if one was picked.
  class_hour: 'INTEGER',
})) {
  if (!historyColumns.has(col)) {
    db.exec(`ALTER TABLE checkout_history ADD COLUMN ${col} ${def}`);
  }
}
// One-time backfill: carry the old is_read flag into the new reading_status
// column for libraries that were created before "reading" existed.
if (!existingColumns.has('reading_status')) {
  db.exec(`UPDATE books SET reading_status = 'read' WHERE is_read = 1 AND reading_status = 'unread'`);
}

// ---------- Libraries (dynamic — not just "personal"/"school") ----------
const listLibrariesStmt = db.prepare('SELECT * FROM libraries ORDER BY sort_order ASC, name COLLATE NOCASE ASC');
const findLibraryBySlugStmt = db.prepare('SELECT * FROM libraries WHERE slug = ?');
const insertLibraryStmt = db.prepare(
  'INSERT INTO libraries (slug, name, icon, sort_order) VALUES (?, ?, ?, ?)'
);
const maxLibrarySortOrderStmt = db.prepare('SELECT MAX(sort_order) AS m FROM libraries');

function slugify(name) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function uniqueLibrarySlug(name) {
  const base = slugify(name) || 'library';
  let slug = base;
  let n = 2;
  while (findLibraryBySlugStmt.get(slug)) {
    slug = `${base}-${n}`;
    n += 1;
  }
  return slug;
}

// Resolve any incoming "library" query/body value to a real library slug —
// or the special 'all' value, which means "every library, unscoped". Falls
// back to the first library (by sort order) for anything unrecognized.
function cleanLibrary(v) {
  if (v === 'all') return 'all';
  if (v && findLibraryBySlugStmt.get(v)) return v;
  const libs = listLibrariesStmt.all();
  return libs.length ? libs[0].slug : 'personal';
}

function listLibrariesWithCounts() {
  const counts = db.prepare('SELECT library, COUNT(*) AS n FROM books GROUP BY library').all();
  const countMap = new Map(counts.map((c) => [c.library, c.n]));
  return listLibrariesStmt.all().map((lib) => ({ ...lib, book_count: countMap.get(lib.slug) || 0 }));
}

const insertStmt = db.prepare(`
  INSERT INTO books (isbn, title, authors, publisher, published_date, page_count, height_cm, description, cover_url, source, genre, fiction_type, library, categories, lexile, grade_level)
  VALUES (@isbn, @title, @authors, @publisher, @published_date, @page_count, @height_cm, @description, @cover_url, @source, @genre, @fiction_type, @library, @categories, @lexile, @grade_level)
`);
const findByIsbnStmt = db.prepare('SELECT * FROM books WHERE isbn = ?');
const findByIdStmt = db.prepare('SELECT * FROM books WHERE id = ?');
const deleteStmt = db.prepare('DELETE FROM books WHERE id = ?');
const checkoutStmt = db.prepare(`
  UPDATE books
  SET status = 'checked_out', borrower = ?, checked_out_at = datetime('now'),
      due_at = ?, due_time = ?, checkout_kind = ?
  WHERE id = ? AND status = 'available'
`);
const checkinStmt = db.prepare(`
  UPDATE books
  SET status = 'available', borrower = NULL, checked_out_at = NULL, due_at = NULL,
      due_time = NULL, checkout_kind = NULL, class_hour = NULL
  WHERE id = ? AND status = 'checked_out'
`);
const setReadingStatusStmt = db.prepare(
  'UPDATE books SET reading_status = ?, reading_started_at = ? WHERE id = ?'
);
const setReadingStartedStmt = db.prepare('UPDATE books SET reading_started_at = ? WHERE id = ?');
const setRatingStmt = db.prepare('UPDATE books SET rating = ? WHERE id = ?');
const setNotesStmt = db.prepare('UPDATE books SET notes = ? WHERE id = ?');
const setReadingLevelStmt = db.prepare('UPDATE books SET lexile = ?, grade_level = ? WHERE id = ?');
const setGenreStmt = db.prepare('UPDATE books SET genre = ?, fiction_type = ? WHERE id = ?');
const setCoverStmt = db.prepare('UPDATE books SET cover_url = ? WHERE id = ?');
const insertSessionStmt = db.prepare(`
  INSERT INTO reading_sessions (book_id, started_at, finished_at, duration_days)
  VALUES (?, ?, ?, ?)
`);
const sessionsForBookStmt = db.prepare(`
  SELECT * FROM reading_sessions WHERE book_id = ? ORDER BY finished_at DESC
`);
const findSessionStmt = db.prepare('SELECT * FROM reading_sessions WHERE id = ? AND book_id = ?');
const updateSessionStmt = db.prepare(
  'UPDATE reading_sessions SET started_at = ?, finished_at = ?, duration_days = ? WHERE id = ?'
);
const deleteSessionStmt = db.prepare('DELETE FROM reading_sessions WHERE id = ?');

// Checkout / borrower history
const insertCheckoutHistoryStmt = db.prepare(`
  INSERT INTO checkout_history (book_id, borrower, checked_out_at, returned_at, notes, rating, checkout_kind, due_time, due_at, class_hour)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const openCheckoutHistoryForBookStmt = db.prepare(`
  SELECT * FROM checkout_history WHERE book_id = ? AND returned_at IS NULL ORDER BY checked_out_at DESC LIMIT 1
`);
const returnCheckoutHistoryStmt = db.prepare('UPDATE checkout_history SET returned_at = ? WHERE id = ?');
const checkoutHistoryForBookStmt = db.prepare(`
  SELECT * FROM checkout_history WHERE book_id = ? ORDER BY checked_out_at DESC
`);
const findCheckoutHistoryStmt = db.prepare('SELECT * FROM checkout_history WHERE id = ? AND book_id = ?');
const updateCheckoutHistoryStmt = db.prepare(`
  UPDATE checkout_history SET borrower = ?, checked_out_at = ?, returned_at = ?, notes = ?, rating = ? WHERE id = ?
`);
const deleteCheckoutHistoryStmt = db.prepare('DELETE FROM checkout_history WHERE id = ?');

// Shelves
const listShelvesStmt = db.prepare(`
  SELECT s.*, COUNT(bs.book_id) AS book_count
  FROM shelves s
  LEFT JOIN book_shelves bs ON bs.shelf_id = s.id
  WHERE s.library = ?
  GROUP BY s.id
  ORDER BY s.name COLLATE NOCASE
`);
const insertShelfStmt = db.prepare('INSERT INTO shelves (name, library) VALUES (?, ?)');
const findShelfByNameStmt = db.prepare('SELECT * FROM shelves WHERE name = ? COLLATE NOCASE AND library = ?');
const findShelfByIdStmt = db.prepare('SELECT * FROM shelves WHERE id = ?');
const deleteShelfStmt = db.prepare('DELETE FROM shelves WHERE id = ?');
const addBookToShelfStmt = db.prepare('INSERT OR IGNORE INTO book_shelves (book_id, shelf_id) VALUES (?, ?)');
const removeBookFromShelfStmt = db.prepare('DELETE FROM book_shelves WHERE book_id = ? AND shelf_id = ?');
const shelvesForBookStmt = db.prepare(`
  SELECT s.id, s.name FROM shelves s
  JOIN book_shelves bs ON bs.shelf_id = s.id
  WHERE bs.book_id = ?
  ORDER BY s.name COLLATE NOCASE
`);

// Tags
const listTagsStmt = db.prepare(`
  SELECT t.*, COUNT(bt.book_id) AS book_count
  FROM tags t
  LEFT JOIN book_tags bt ON bt.tag_id = t.id
  WHERE t.library = ?
  GROUP BY t.id
  ORDER BY t.name COLLATE NOCASE
`);
const insertTagStmt = db.prepare('INSERT INTO tags (name, library) VALUES (?, ?)');
const findTagByNameStmt = db.prepare('SELECT * FROM tags WHERE name = ? COLLATE NOCASE AND library = ?');
const addBookTagStmt = db.prepare('INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)');
const removeBookTagStmt = db.prepare('DELETE FROM book_tags WHERE book_id = ? AND tag_id = ?');
const tagsForBookStmt = db.prepare(`
  SELECT t.id, t.name FROM tags t
  JOIN book_tags bt ON bt.tag_id = t.id
  WHERE bt.book_id = ?
  ORDER BY t.name COLLATE NOCASE
`);

// List of distinct genres in use (per library, or every library at once), for
// the filter dropdown. Genres live directly on the book row (not a separate
// per-library table like shelves/tags), so an "all libraries" view is just a
// second query with that one WHERE clause dropped.
const listGenresStmt = db.prepare(`
  SELECT genre, COUNT(*) AS book_count
  FROM books
  WHERE genre IS NOT NULL AND genre != '' AND library = ?
  GROUP BY genre COLLATE NOCASE
  ORDER BY genre COLLATE NOCASE
`);
const listGenresAllLibrariesStmt = db.prepare(`
  SELECT genre, COUNT(*) AS book_count
  FROM books
  WHERE genre IS NOT NULL AND genre != ''
  GROUP BY genre COLLATE NOCASE
  ORDER BY genre COLLATE NOCASE
`);

// Attach tags + shelves + reading history + borrower history to a raw book row.
function hydrateBook(book) {
  if (!book) return book;
  const history = checkoutHistoryForBookStmt.all(book.id);
  // Copy accounting. Every open loan (returned_at still NULL) is one copy in
  // someone's hands, so the counts are derived rather than stored — there is
  // no separate tally that can drift out of step with the loan records.
  const openLoans = history.filter((h) => !h.returned_at);
  const copies = Math.max(1, Number(book.copies) || 1);
  const checkedOutCount = Math.min(openLoans.length, copies);
  const availableCount = Math.max(0, copies - checkedOutCount);

  return {
    ...book,
    copies,
    checked_out_count: checkedOutCount,
    available_count: availableCount,
    // A title only counts as "checked out" once every copy is gone.
    status: availableCount > 0 ? 'available' : 'checked_out',
    // Who currently holds a copy, and when each is due back.
    currentLoans: openLoans.map((h) => ({
      id: h.id,
      borrower: h.borrower,
      checked_out_at: h.checked_out_at,
      due_at: h.due_at || null,
      due_time: h.due_time || null,
      checkout_kind: h.checkout_kind || 'standard',
      class_hour: h.class_hour == null ? null : Number(h.class_hour),
    })),
    is_read: !!book.is_read,
    tags: tagsForBookStmt.all(book.id),
    shelves: shelvesForBookStmt.all(book.id),
    sessions: sessionsForBookStmt.all(book.id),
    checkoutHistory: history,
    borrowerCount: new Set(history.map((h) => h.borrower.toLowerCase())).size,
  };
}

function getBookOrNull(id) {
  const book = findByIdStmt.get(id);
  return book ? hydrateBook(book) : null;
}

function findOrCreateTag(name, library) {
  const clean = name.trim();
  if (!clean) return null;
  const existing = findTagByNameStmt.get(clean, library);
  if (existing) return existing;
  const info = insertTagStmt.run(clean, library);
  return { id: info.lastInsertRowid, name: clean, library };
}

// Build the (possibly filtered) list of books: text search, reading status,
// shelf membership, tag, and/or genre — all combinable, scoped to a library
// unless library is 'all' (every library at once — shelf filtering doesn't
// apply there since shelves belong to exactly one library, and a tag filter
// matches the tag name in any library rather than one specific library's tag).
// Sort options for the library list. Whitelisted rather than interpolated
// from the query string, since this goes straight into the ORDER BY clause.
// NOCASE keeps "anderson" next to "Anderson" instead of after "Zweig", and
// every option falls back to a stable secondary key.
const BOOK_SORTS = {
  added_desc: 'b.added_at DESC',
  added_asc: 'b.added_at ASC',
  title_asc: 'b.title COLLATE NOCASE ASC, b.added_at DESC',
  title_desc: 'b.title COLLATE NOCASE DESC, b.added_at DESC',
  author_asc: 'b.authors COLLATE NOCASE ASC, b.title COLLATE NOCASE ASC',
  author_desc: 'b.authors COLLATE NOCASE DESC, b.title COLLATE NOCASE ASC',
};

// Lexile measures are text ("740L", "AD740L", "BR200L"), so comparing them
// needs the digits pulled out. Returns null when there's no number to read.
function lexileNumber(raw) {
  const match = String(raw || '').match(/(\d+)/);
  return match ? Number(match[1]) : null;
}

// The Lexile column is free text, so a numeric range filter has to read the
// digits out of each value rather than let SQL compare strings. Books with no
// Lexile recorded drop out of the list whenever a range is active — an
// unmeasured book can't be said to fall inside one.
function filterByLexile(rows, min, max) {
  const lo = min === '' || min === undefined || min === null ? null : Number(min);
  const hi = max === '' || max === undefined || max === null ? null : Number(max);
  if (lo === null && hi === null) return rows;

  return rows.filter((row) => {
    const value = lexileNumber(row.lexile);
    if (value === null) return false;
    if (lo !== null && value < lo) return false;
    if (hi !== null && value > hi) return false;
    return true;
  });
}

function listBooks({ q, status, shelfId, tag, genre, library, gradeLevel, lexileMin, lexileMax, sort } = {}) {
  const lib = cleanLibrary(library);
  const joins = [];
  // SQLite binds "?" placeholders in the order they appear in the final SQL
  // TEXT, not the order values are pushed here — and the JOIN clauses are
  // spliced in before the WHERE clause. So join params and where params are
  // kept in two separate arrays and concatenated join-then-where below,
  // matching the actual placeholder order in the assembled string.
  const joinParams = [];
  const where = [];
  const whereParams = [];
  if (lib !== 'all') {
    where.push('b.library = ?');
    whereParams.push(lib);
  }

  if (shelfId) {
    joins.push('JOIN book_shelves fbs ON fbs.book_id = b.id AND fbs.shelf_id = ?');
    joinParams.push(shelfId);
  }
  if (tag) {
    if (lib === 'all') {
      joins.push('JOIN book_tags fbt ON fbt.book_id = b.id JOIN tags ft ON ft.id = fbt.tag_id AND ft.name = ? COLLATE NOCASE');
      joinParams.push(tag);
    } else {
      joins.push('JOIN book_tags fbt ON fbt.book_id = b.id JOIN tags ft ON ft.id = fbt.tag_id AND ft.name = ? COLLATE NOCASE AND ft.library = ?');
      joinParams.push(tag, lib);
    }
  }
  if (q) {
    where.push(
      '(b.title LIKE ? OR b.authors LIKE ? OR b.isbn LIKE ? OR b.genre LIKE ? OR b.categories LIKE ? OR b.lexile LIKE ? OR b.grade_level LIKE ?)'
    );
    whereParams.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status === 'read' || status === 'reading' || status === 'unread') {
    where.push('b.reading_status = ?');
    whereParams.push(status);
  }
  if (genre) {
    where.push('b.genre = ? COLLATE NOCASE');
    whereParams.push(genre);
  }

  if (gradeLevel) {
    where.push('b.grade_level = ? COLLATE NOCASE');
    whereParams.push(gradeLevel);
  }

  let sql = 'SELECT DISTINCT b.* FROM books b ' + joins.join(' ');
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY ' + (BOOK_SORTS[sort] || BOOK_SORTS.added_desc);

  const rows = filterByLexile(db.prepare(sql).all(...joinParams, ...whereParams), lexileMin, lexileMax);
  return rows.map(hydrateBook);
}

// ---------- Helpers ----------

// Normalize a scanned/typed barcode into a clean ISBN-10/13 digit string.
function normalizeIsbn(raw) {
  if (!raw) return '';
  return String(raw).trim().toUpperCase().replace(/[^0-9X]/g, '');
}

function isValidIsbn(isbn) {
  return isbn.length === 10 || isbn.length === 13;
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function isValidDateStr(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s || '');
}

function daysBetween(startStr, endStr) {
  const start = new Date(startStr + 'T00:00:00Z');
  const end = new Date(endStr + 'T00:00:00Z');
  return Math.max(0, Math.round((end - start) / 86400000));
}

// The audience/reading-level bands the lookup APIs actually signal. There is
// no free source of real Lexile measures (MetaMetrics licenses that data), so
// nothing here ever invents one — the Lexile field is left for the user to
// fill in. What the category strings DO support is a coarse, honest guess at
// a grade band, offered as a pre-filled suggestion the user can overwrite.
const GRADE_BAND_RULES = [
  { test: /picture book|board book|beginning reader|early reader/i, grade: 'K-2' },
  { test: /juvenile|middle grade|children/i, grade: '3-6' },
  { test: /young adult|teen/i, grade: '7-12' },
];

function suggestGradeLevel(categoryList) {
  const haystack = (categoryList || []).join(' ');
  if (!haystack) return null;
  for (const rule of GRADE_BAND_RULES) {
    if (rule.test.test(haystack)) return rule.grade;
  }
  // Adult/general titles get no guess rather than a misleading one.
  return null;
}

// ---------- Physical dimensions ----------
// Google Books reports dimensions as strings with a unit ("24.00 cm",
// "9.50 inches"); Open Library gives one string for all three ("8.5 x 5.5 x
// 0.9 inches", height first). Both are normalised to centimetres here, and
// anything outside the range a real book occupies is dropped rather than
// drawn — a bad number would put a spine through the shelf above.
const CM_PER_UNIT = { cm: 1, centimeters: 1, centimetres: 1, mm: 0.1, millimeters: 0.1, in: 2.54, inch: 2.54, inches: 2.54, '"': 2.54 };

function toCm(value, unit) {
  const n = Number(value);
  const factor = CM_PER_UNIT[String(unit || 'cm').toLowerCase()];
  if (!Number.isFinite(n) || !factor) return null;
  const cm = n * factor;
  // A matchbook-sized miniature and an atlas are the practical extremes.
  return cm >= 8 && cm <= 45 ? Math.round(cm * 10) / 10 : null;
}

// "24.00 cm" / "9.5 inches" / "240 mm"
function parseDimensionCm(text) {
  const m = /([\d.]+)\s*(cm|centimet(?:er|re)s?|mm|millimet(?:er|re)s?|in|inch|inches|")/i.exec(String(text || ''));
  return m ? toCm(m[1], m[2]) : null;
}

// Open Library: "8.5 x 5.5 x 0.9 inches" — height is the first number.
function parsePhysicalDimensionsCm(text) {
  const s = String(text || '');
  const nums = s.match(/[\d.]+/g);
  if (!nums || !nums.length) return null;
  const unit = /inch|"/i.test(s) ? 'inches' : /mm|millimet/i.test(s) ? 'mm' : 'cm';
  return toCm(nums[0], unit);
}

// Open Library's `jscmd=data` response carries no description at all. The
// synopsis lives on the WORK record, one hop further: /isbn/<isbn>.json gives
// an edition whose `works[0].key` points at /works/<id>.json, which has it.
// The same record also carries the volume's physical dimensions, so both come
// back from one call. Only ever reached on the fallback path, so it costs
// nothing in the common case where Google Books answered.
const EMPTY_EDITION = { description: '', height_cm: null };
async function fetchOpenLibraryEdition(isbn) {
  try {
    const edRes = await fetch(`https://openlibrary.org/isbn/${encodeURIComponent(isbn)}.json`);
    if (!edRes.ok) return EMPTY_EDITION;
    const edition = await edRes.json();
    const height_cm = parsePhysicalDimensionsCm(edition.physical_dimensions);
    const workKey = edition.works && edition.works[0] && edition.works[0].key;
    if (!workKey) return { description: '', height_cm };

    const workRes = await fetch(`https://openlibrary.org${workKey}.json`);
    if (!workRes.ok) return { description: '', height_cm };
    const work = await workRes.json();

    // Open Library returns description either as a plain string or as
    // { type: '/type/text', value: '...' } — both shapes are common.
    const description = work.description;
    if (typeof description === 'string') return { description, height_cm };
    if (description && typeof description.value === 'string') return { description: description.value, height_cm };
    return { description: '', height_cm };
  } catch (err) {
    console.error('Open Library edition lookup failed:', err.message);
    return EMPTY_EDITION;
  }
}

// Categories arrive in whatever languages a book has been catalogued in —
// Open Library in particular mixes Portuguese, Spanish and Russian subjects
// into English records. Only English ones are kept.
//
// Non-Latin scripts are unambiguous and caught outright. Latin-script
// languages can't be identified with certainty from two or three words, so
// this uses two practical signals: letters English doesn't use (ã, ñ, ç, ø,
// ł…) and short function words that are common in other languages and rare as
// whole words in English category names. It is a heuristic — an unusual
// English heading could be dropped — but it errs toward dropping rather than
// keeping, since a wrong category is worse than a missing one.
const NON_LATIN_SCRIPT = /[Ѐ-ӿͰ-Ͽ֐-׿؀-ۿऀ-ॿ぀-ヿ㐀-鿿가-힯]/;
const NON_ENGLISH_LETTERS = /[ãõñçåøæłżśćęąíóúáéêôîûùòìäöüß]/i;
const NON_ENGLISH_WORDS =
  /\b(el|la|los|las|del|une|une|des|une|le|les|du|et|dans|und|der|die|das|mit|für|il|lo|gli|della|dei|em|de|da|do|dos|das|para|com|ficc?ión|ficção|literatura|infantil|juvenil|roman|livre|livros|libros|kinder|jugend|geschichte|histoire|novela|cuentos|niños|obras)\b/i;

function isEnglishCategory(value) {
  const text = String(value || '');
  if (NON_LATIN_SCRIPT.test(text)) return false;
  if (NON_ENGLISH_LETTERS.test(text)) return false;
  if (NON_ENGLISH_WORDS.test(text)) return false;
  return true;
}

// ---------- Category hygiene ----------
// Open Library subjects in particular are a mix of real subject headings and
// machine tags — "series:Luz_e_Escuridão", "nyt:chapter-books", "lending
// library", "Protected DAISY", "Accessible book". Those are cataloguing
// exhaust, not something to show a reader or to title a genre with, so they
// are dropped before anything downstream sees them.
const CATEGORY_JUNK_PATTERNS = [
  /:/,                       // machine tags: "series:…", "nyt:…", "award:…"
  /_/,                       // slugified tags: "accessible_book"
  /^\d+$/,                   // bare numbers
  /\bdaisy\b/i,              // "Protected DAISY"
  /accessible book/i,
  /^in library$/i,
  /lending library/i,
  /internet archive/i,
  /overdrive/i,
  /^large type books$/i,
  /^reading level/i,
  /^open library/i,
  /^ol\d+/i,
];

// Words that mark a category as a genuinely useful shelf label rather than an
// incidental one, used to rank the keepers.
const CATEGORY_QUALITY_WORDS =
  /\b(fiction|nonfiction|non-fiction|fantasy|science|history|biography|mystery|romance|adventure|poetry|drama|humor|horror|thriller|juvenile|young adult|children|classic|literature|art|music|travel|cooking|philosophy|religion|politics|business|education|reference|graphic novel|comics|memoir|essays|short stories)\b/i;

function isUsableCategory(raw) {
  const value = String(raw || '').trim();
  if (value.length < 2 || value.length > 60) return false;
  return !CATEGORY_JUNK_PATTERNS.some((pattern) => pattern.test(value));
}

// Higher scores sort first, so the ten shown by default are the ten most
// recognisable ones rather than whatever order the API happened to return.
function categoryScore(value) {
  let score = 0;
  if (CATEGORY_QUALITY_WORDS.test(value)) score += 10;
  const words = value.split(/\s+/).length;
  if (words <= 4) score += 4;
  else if (words <= 6) score += 1;
  // Prefer properly capitalised headings over shouty or lowercase fragments.
  if (/^[A-Z]/.test(value)) score += 2;
  if (value === value.toUpperCase() && value.length > 4) score -= 3;
  if (value.length <= 28) score += 1;
  return score;
}

// Clean, de-duplicate and rank a raw category/subject list. Google Books uses
// slash-delimited paths ("Juvenile Fiction / Animals / General"), so those are
// split into their parts first.
function cleanCategories(rawList) {
  const parts = [];
  for (const raw of rawList || []) {
    String(raw || '')
      .split('/')
      .map((piece) => piece.trim())
      .filter(Boolean)
      .forEach((piece) => parts.push(piece));
  }

  const seen = new Map();
  for (const part of parts) {
    if (!isUsableCategory(part)) continue;
    if (!isEnglishCategory(part)) continue;
    if (/^general$/i.test(part)) continue; // "…/ General" says nothing
    const key = part.toLowerCase();
    if (!seen.has(key)) seen.set(key, part);
  }

  return [...seen.values()].sort((a, b) => categoryScore(b) - categoryScore(a));
}

// The genre is one human-readable label, taken from the best-ranked category
// that survived cleaning. Anything that wouldn't read sensibly on a shelf
// leaves the genre empty rather than filling it with noise.
function deriveGenreFromCategories(cleanList, rawList) {
  const joined = (rawList || []).join(' ').toLowerCase();
  let fictionType = 'Unknown';
  if (/nonfiction|non-fiction/.test(joined)) fictionType = 'Nonfiction';
  else if (/fiction/.test(joined)) fictionType = 'Fiction';

  // Prefer a category that actually reads like a genre.
  const genre = cleanList.find((c) => CATEGORY_QUALITY_WORDS.test(c)) || cleanList[0] || null;
  return { genre: genre || null, fictionType };
}

// Guess a single genre label + fiction/nonfiction classification from the
// category/subject metadata a lookup API returns — no extra API calls, just
// reads what Google Books / Open Library already gave us.
function deriveGenre(categories, subjects) {
  let genre = null;
  let fictionType = 'Unknown';

  if (categories && categories.length) {
    const raw = categories[0];
    const joined = raw.toLowerCase();
    if (/nonfiction/.test(joined)) fictionType = 'Nonfiction';
    else if (/fiction/.test(joined)) fictionType = 'Fiction';

    const segments = raw.split('/').map((s) => s.trim()).filter(Boolean);
    let last = segments[segments.length - 1] || raw;
    if (last.toLowerCase() === 'general' && segments.length > 1) {
      last = segments[segments.length - 2];
    }
    genre = last;
  } else if (subjects && subjects.length) {
    genre = subjects[0];
    const joined = subjects.slice(0, 5).join(' ').toLowerCase();
    if (/nonfiction/.test(joined)) fictionType = 'Nonfiction';
    else if (/fiction/.test(joined)) fictionType = 'Fiction';
  }

  return { genre, fictionType };
}

// Google Books' imageLinks URLs commonly come back as plain http:// even
// though the underlying image is also served over https — behind an https
// reverse proxy or tunnel (e.g. the Cloudflare Tunnel path in DEPLOYMENT.md)
// that's mixed content, which browsers block. books.google.com and
// covers.openlibrary.org both serve https fine, so it's safe to just force
// the scheme.
function toHttps(url) {
  return url ? url.replace(/^http:/, 'https:') : url;
}

// Pick the highest-resolution cover a lookup API offers. Google Books returns
// only `thumbnail`/`smallThumbnail` (~128px wide) for some volumes but
// includes `medium`/`large`/`extraLarge` for others; Open Library has
// small/medium/large. The book detail modal displays the cover large, so
// taking the biggest available keeps it from looking blurry — and each list
// ends with exactly what was used before, so nothing regresses when a book
// only has the small ones.
const GOOGLE_COVER_KEYS = ['extraLarge', 'large', 'medium', 'small', 'thumbnail', 'smallThumbnail'];
const OPEN_LIBRARY_COVER_KEYS = ['large', 'medium', 'small'];

function bestCoverUrl(links, keys) {
  if (!links) return '';
  for (const key of keys) {
    if (links[key]) return links[key];
  }
  return '';
}

// Look up book metadata by ISBN, trying Google Books first, then
// falling back to the Open Library API if nothing is found.
async function lookupBook(isbn) {
  // Both sources are consulted and MERGED, rather than returning on the first
  // hit. Google Books has an entry for nearly every ISBN but frequently omits
  // the description, while Open Library carries a work-level synopsis — so
  // returning early on a Google hit left almost every book with no synopsis at
  // all. Each field now comes from whichever source actually has it.
  const [google, openLibrary] = await Promise.all([
    lookupGoogleBooks(isbn),
    lookupOpenLibrary(isbn),
  ]);

  if (!google && !openLibrary) return null;

  const primary = google || openLibrary;
  const secondary = google ? openLibrary : null;

  const pick = (field) => {
    const first = primary && primary[field];
    if (first !== null && first !== undefined && first !== '') return first;
    const second = secondary && secondary[field];
    return second !== null && second !== undefined && second !== '' ? second : '';
  };

  // Categories from both sources are pooled, then cleaned and ranked once.
  const rawCategories = [
    ...((primary && primary.rawCategories) || []),
    ...((secondary && secondary.rawCategories) || []),
  ];
  const cleanList = cleanCategories(rawCategories);
  const { genre, fictionType } = deriveGenreFromCategories(cleanList, rawCategories);

  const pageCount = (primary && primary.page_count) || (secondary && secondary.page_count) || null;
  const heightCm = (primary && primary.height_cm) || (secondary && secondary.height_cm) || null;

  return {
    title: pick('title') || 'Unknown title',
    authors: pick('authors') || 'Unknown author',
    publisher: pick('publisher'),
    published_date: pick('published_date'),
    page_count: pageCount,
    height_cm: heightCm,
    description: pick('description'),
    cover_url: pick('cover_url'),
    source: google && openLibrary ? 'google-books+open-library' : primary.source,
    genre,
    fiction_type: fictionType,
    categories: cleanList.join(', '),
    grade_level: suggestGradeLevel(cleanList.concat(rawCategories)),
  };
}

async function lookupGoogleBooks(isbn) {
  try {
    const res = await fetch(
      `https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(isbn)}`
    );
    if (!res.ok) return null;
    const data = await res.json();
    const item = data.items && data.items[0];
    if (!item || !item.volumeInfo) return null;

    const v = item.volumeInfo;
    return {
      title: v.title || '',
      authors: (v.authors || []).join(', '),
      publisher: v.publisher || '',
      published_date: v.publishedDate || '',
      page_count: v.pageCount || null,
      height_cm: parseDimensionCm(v.dimensions && v.dimensions.height),
      // Google returns the synopsis as HTML; strip it to plain text.
      description: stripHtml(v.description || ''),
      cover_url: toHttps(bestCoverUrl(v.imageLinks, GOOGLE_COVER_KEYS)),
      source: 'google-books',
      rawCategories: v.categories || [],
    };
  } catch (err) {
    console.error('Google Books lookup failed:', err.message);
    return null;
  }
}

async function lookupOpenLibrary(isbn) {
  try {
    const res = await fetch(
      `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(
        isbn
      )}&format=json&jscmd=data`
    );
    if (!res.ok) return null;
    const data = await res.json();
    const entry = data[`ISBN:${isbn}`];
    if (!entry) return null;

    const subjectNames = (entry.subjects || []).map((s) => s.name || s).filter(Boolean);
    const edition = await fetchOpenLibraryEdition(isbn);
    return {
      title: entry.title || '',
      authors: (entry.authors || []).map((a) => a.name).join(', '),
      publisher: (entry.publishers || []).map((p) => p.name).join(', '),
      published_date: entry.publish_date || '',
      page_count: entry.number_of_pages || null,
      height_cm: edition.height_cm,
      description: edition.description,
      cover_url: toHttps(bestCoverUrl(entry.cover, OPEN_LIBRARY_COVER_KEYS)),
      source: 'open-library',
      rawCategories: subjectNames,
    };
  } catch (err) {
    console.error('Open Library lookup failed:', err.message);
    return null;
  }
}

// Google Books descriptions arrive as HTML fragments (<p>, <br>, <i>…). Keep
// the text and the paragraph breaks, drop the markup.
function stripHtml(value) {
  return String(value || '')
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\/\s*p\s*>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------- API routes ----------

// Scan (or manually enter) an ISBN. Looks up metadata and saves it into the
// given library ("personal" or "school", defaults to "personal").
// Adding a book that's already in the library means the user owns another
// copy, not that they made a mistake — so the existing row gains a copy
// rather than the add being rejected. Returns the updated book.
function addCopyToExisting(bookId) {
  db.prepare('UPDATE books SET copies = COALESCE(copies, 1) + 1 WHERE id = ?').run(bookId);
  return getBookOrNull(bookId);
}

// Optionally file a newly added book onto a bookshelf. Adding to a shelf is
// opt-in — with no shelf_id the book simply lands in the library unshelved,
// which is the default the Add a Book form ships with. The shelf must belong
// to the same library the book went into.
function assignShelfOnAdd(bookId, shelfId, library) {
  if (!bookId || !shelfId) return;
  const shelf = db.prepare('SELECT * FROM shelves WHERE id = ?').get(shelfId);
  if (!shelf || shelf.library !== library) return;
  addBookToShelfStmt.run(bookId, shelfId);
}

app.post('/api/scan', async (req, res) => {
  const isbn = normalizeIsbn(req.body.isbn);
  const library = cleanLibrary(req.body.library);

  if (!isValidIsbn(isbn)) {
    return res.status(400).json({ error: `"${req.body.isbn}" doesn't look like a valid ISBN.` });
  }

  const existing = findByIsbnStmt.get(isbn);
  if (existing) {
    const book = addCopyToExisting(existing.id);
    assignShelfOnAdd(existing.id, req.body.shelf_id, library);
    return res.status(200).json({ book, duplicate: true, copyAdded: true });
  }

  const meta = await lookupBook(isbn);
  if (!meta) {
    return res.status(404).json({
      error: `No book found for ISBN ${isbn}. You can add it manually instead.`,
      isbn,
    });
  }

  const record = {
    isbn,
    title: meta.title,
    authors: meta.authors,
    publisher: meta.publisher,
    published_date: meta.published_date,
    page_count: meta.page_count,
    height_cm: meta.height_cm || null,
    description: meta.description,
    cover_url: meta.cover_url,
    source: meta.source,
    genre: meta.genre || null,
    fiction_type: meta.fiction_type || 'Unknown',
    library,
    categories: meta.categories || null,
    // Anything the user typed into the reading-level fields wins over the
    // grade band we guessed from the categories.
    lexile: (req.body.lexile || '').trim() || null,
    grade_level: (req.body.grade_level || '').trim() || meta.grade_level || null,
  };

  insertStmt.run(record);
  const savedRow = findByIsbnStmt.get(isbn);
  assignShelfOnAdd(savedRow && savedRow.id, req.body.shelf_id, library);
  const saved = getBookOrNull(savedRow.id);
  res.status(201).json({ book: saved, duplicate: false });
});

// Look up a book's metadata WITHOUT saving it. This is what "batch" scanning
// uses: each scan stages a book in a list the user reviews, and nothing is
// written to the database until they commit the whole batch (see
// /api/scan/batch below). Single-scan mode still uses /api/scan, which looks
// up and saves in one step.
app.post('/api/lookup', async (req, res) => {
  const isbn = normalizeIsbn(req.body.isbn);

  if (!isValidIsbn(isbn)) {
    return res.status(400).json({ error: `"${req.body.isbn}" doesn't look like a valid ISBN.` });
  }

  const existing = findByIsbnStmt.get(isbn);
  if (existing) {
    return res.status(200).json({ isbn, duplicate: true, book: getBookOrNull(existing.id) });
  }

  const meta = await lookupBook(isbn);
  if (!meta) {
    return res.status(404).json({
      error: `No book found for ISBN ${isbn}. You can add it manually instead.`,
      isbn,
    });
  }

  res.status(200).json({ isbn, duplicate: false, meta });
});

// Commit a whole batch of staged books at once. Takes the metadata already
// fetched by /api/lookup so we don't hit the external lookup APIs a second
// time for every book. Duplicates are skipped rather than failing the batch,
// so one already-owned book can't block the other nineteen.
app.post('/api/scan/batch', (req, res) => {
  const library = cleanLibrary(req.body.library);
  const incoming = Array.isArray(req.body.books) ? req.body.books : [];

  if (!incoming.length) {
    return res.status(400).json({ error: 'No books were sent in this batch.' });
  }

  const results = [];
  const seen = new Set();

  for (const entry of incoming) {
    const isbn = normalizeIsbn(entry && entry.isbn);

    if (!isValidIsbn(isbn)) {
      results.push({ isbn: (entry && entry.isbn) || '', status: 'invalid' });
      continue;
    }
    // Guard against the same book appearing twice within one batch (easy to
    // do by double-scanning) — the first one wins, the rest are duplicates.
    if (seen.has(isbn)) {
      results.push({ isbn, status: 'duplicate', title: entry.title || '' });
      continue;
    }
    seen.add(isbn);

    const existing = findByIsbnStmt.get(isbn);
    if (existing) {
      addCopyToExisting(existing.id);
      assignShelfOnAdd(existing.id, req.body.shelf_id, library);
      results.push({ isbn, status: 'copy-added', title: existing.title });
      continue;
    }

    try {
      insertStmt.run({
        isbn,
        title: entry.title || 'Untitled',
        authors: entry.authors || '',
        publisher: entry.publisher || '',
        published_date: entry.published_date || '',
        page_count: entry.page_count || null,
        height_cm: entry.height_cm || null,
        description: entry.description || '',
        cover_url: entry.cover_url || '',
        source: entry.source || 'batch-scan',
        genre: entry.genre || null,
        fiction_type: entry.fiction_type || 'Unknown',
        library,
        categories: entry.categories || null,
        lexile: (entry.lexile || '').trim() || null,
        grade_level: (entry.grade_level || '').trim() || null,
      });
      const savedRow = findByIsbnStmt.get(isbn);
      assignShelfOnAdd(savedRow && savedRow.id, req.body.shelf_id, library);
      results.push({
        isbn,
        status: 'added',
        title: entry.title || 'Untitled',
        book: savedRow ? getBookOrNull(savedRow.id) : null,
      });
    } catch (err) {
      console.error('Batch insert failed for', isbn, err.message);
      results.push({ isbn, status: 'failed', title: entry.title || '' });
    }
  }

  res.status(201).json({
    results,
    added: results.filter((r) => r.status === 'added').length,
    copiesAdded: results.filter((r) => r.status === 'copy-added').length,
    duplicates: results.filter((r) => r.status === 'duplicate').length,
    failed: results.filter((r) => r.status === 'failed' || r.status === 'invalid').length,
  });
});

// Manually add a book (used when lookup fails or for records with no barcode).
app.post('/api/books', (req, res) => {
  const isbn = normalizeIsbn(req.body.isbn) || `manual-${Date.now()}`;
  const library = cleanLibrary(req.body.library);
  const existing = findByIsbnStmt.get(isbn);
  if (existing) {
    const book = addCopyToExisting(existing.id);
    assignShelfOnAdd(existing.id, req.body.shelf_id, library);
    return res.status(200).json({ book, duplicate: true, copyAdded: true });
  }
  const record = {
    isbn,
    title: req.body.title || 'Untitled',
    authors: req.body.authors || '',
    publisher: req.body.publisher || '',
    published_date: req.body.published_date || '',
    page_count: req.body.page_count || null,
    height_cm: Number(req.body.height_cm) || null,
    description: req.body.description || '',
    cover_url: req.body.cover_url || '',
    source: 'manual',
    genre: req.body.genre || null,
    fiction_type: req.body.fiction_type || 'Unknown',
    library,
    categories: req.body.categories || null,
    lexile: (req.body.lexile || '').trim() || null,
    grade_level: (req.body.grade_level || '').trim() || null,
  };
  insertStmt.run(record);
  const savedRow = findByIsbnStmt.get(isbn);
  assignShelfOnAdd(savedRow && savedRow.id, req.body.shelf_id, library);
  const saved = getBookOrNull(savedRow.id);
  res.status(201).json({ book: saved, duplicate: false });
});

// List / search / filter a library.
// Query params: library ("personal" | "school"), q (text search),
// status ("unread" | "reading" | "read"), shelf (shelf id), tag (tag name),
// genre (genre label).
// Export a library (or every library at once) as a real .xlsx workbook. The
// spreadsheet is built in-process — see xlsx-export.js — so this adds no
// npm dependency.
app.get('/api/export.xlsx', (req, res) => {
  const { buildXlsx, EXPORT_HEADERS, exportRow } = require('./xlsx-export.js');
  const library = cleanLibrary(req.query.library);

  const nameBySlug = new Map(listLibrariesStmt.all().map((l) => [l.slug, l.name]));
  const libraryNameFor = (slug) => nameBySlug.get(slug) || slug || '';

  const books = listBooks({ library });
  const label = library === 'all' ? 'All libraries' : libraryNameFor(library);

  const bytes = buildXlsx({
    sheetName: label,
    headers: EXPORT_HEADERS,
    rows: books.map((b) => exportRow(b, libraryNameFor)),
  });

  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = `my-shelves-${library === 'all' ? 'all-libraries' : library}-${stamp}.xlsx`;

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(Buffer.from(bytes));
});

// Edit a book's reading level. Both fields are free text: Lexile measures
// carry prefixes ("AD740L") and a grade level may be a band ("4-6"), so
// neither is coerced to a number — they're stored as typed, trimmed.
app.post('/api/books/:id/reading-level', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });

  const lexile = (req.body.lexile || '').trim().slice(0, 40) || null;
  const gradeLevel = (req.body.grade_level || '').trim().slice(0, 40) || null;

  setReadingLevelStmt.run(lexile, gradeLevel, req.params.id);
  res.json({ book: getBookOrNull(req.params.id) });
});

// Edit a book's synopsis — used when no lookup source had one and the user
// wants to write their own.
app.post('/api/books/:id/synopsis', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });
  const description = String(req.body.description || '').trim().slice(0, 8000);
  db.prepare('UPDATE books SET description = ? WHERE id = ?').run(description || null, req.params.id);
  res.json({ book: getBookOrNull(req.params.id) });
});

app.get('/api/books', (req, res) => {
  const q = (req.query.q || '').trim();
  const status = (req.query.status || '').trim();
  const shelfId = req.query.shelf ? Number(req.query.shelf) : null;
  const tag = (req.query.tag || '').trim();
  const genre = (req.query.genre || '').trim();
  const library = cleanLibrary(req.query.library);
  const gradeLevel = (req.query.grade || '').trim();
  const lexileMin = (req.query.lexile_min || '').trim();
  const lexileMax = (req.query.lexile_max || '').trim();
  const sort = (req.query.sort || '').trim();

  res.json(listBooks({ q, status, shelfId, tag, genre, library, gradeLevel, lexileMin, lexileMax, sort }));
});

// ---------- Class hours ----------
// A school library lends a book for one period: "back by the end of 3rd
// hour". The schedule belongs to the library; a loan records only WHICH hour
// was picked, and the server resolves that to a clock time at checkout — so
// correcting a bell schedule later never rewrites loans that already happened.
//
// A library that has never been set up gets this default answered back, and
// nothing is written until the user saves a schedule of their own.
const CLASS_HOUR_COUNT = 7;
const DEFAULT_CLASS_HOURS = ['08:50', '09:45', '10:40', '11:35', '12:55', '13:50', '14:45'];

function defaultClassHours() {
  return DEFAULT_CLASS_HOURS.map((ends_at, i) => ({ hour: i + 1, ends_at, configured: false }));
}

function cleanTimeOfDay(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

function classHoursFor(library) {
  const rows = db
    .prepare('SELECT hour, ends_at FROM class_hours WHERE library = ? ORDER BY hour')
    .all(library);
  const byHour = new Map(rows.map((r) => [Number(r.hour), r.ends_at]));
  return defaultClassHours().map((d) => ({
    hour: d.hour,
    ends_at: byHour.get(d.hour) || d.ends_at,
    configured: byHour.has(d.hour),
  }));
}

app.get('/api/class-hours', (req, res) => {
  const library = cleanLibrary(req.query.library);
  // `defaults` travels with the answer so the settings panel's "restore
  // defaults" button has no second copy of the schedule to fall out of step.
  res.json({ library, hours: classHoursFor(library), defaults: defaultClassHours() });
});

app.put('/api/class-hours', (req, res) => {
  const library = cleanLibrary(req.body.library);
  const incoming = Array.isArray(req.body.hours) ? req.body.hours : [];
  const clean = [];
  for (const row of incoming) {
    const hour = Number(row && row.hour);
    if (!Number.isInteger(hour) || hour < 1 || hour > CLASS_HOUR_COUNT) continue;
    const endsAt = cleanTimeOfDay(row.ends_at);
    if (!endsAt) return res.status(400).json({ error: `Hour ${hour} needs a time in HH:MM.` });
    clean.push({ hour, ends_at: endsAt });
  }
  if (!clean.length) return res.status(400).json({ error: 'Nothing to save.' });
  const save = db.transaction(() => {
    for (const row of clean) {
      db.prepare(
        `INSERT INTO class_hours (library, hour, ends_at) VALUES (?, ?, ?)
         ON CONFLICT(library, hour) DO UPDATE SET ends_at = excluded.ends_at`
      ).run(library, row.hour, row.ends_at);
    }
  });
  save();
  res.json({ library, hours: classHoursFor(library), defaults: defaultClassHours() });
});

// ---------- What a book looks like on the shelf ----------
// The shelf view binds each book in the average colour of its cover, which it
// reads off a canvas. A cross-origin image would taint that canvas, so the
// cover is served back through our own origin here. The URL is never taken
// from the request — it is read from the book's own row — so this cannot be
// pointed anywhere the library does not already store.
function isUnroutableHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return (
    h === 'localhost' || h === '::1' || h === '0.0.0.0' ||
    /\.(local|internal|localdomain)$/.test(h) ||
    /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^169\.254\./.test(h) ||
    /^f[cd][0-9a-f]{2}:/.test(h)
  );
}

app.get('/api/books/:id/cover', async (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book || !book.cover_url) return res.status(404).end();
  let url;
  try {
    url = new URL(book.cover_url);
  } catch (err) {
    return res.status(400).end();
  }
  if (url.protocol !== 'https:' || isUnroutableHost(url.hostname)) return res.status(400).end();
  try {
    const upstream = await fetch(url.href);
    if (!upstream.ok) return res.status(502).end();
    const type = upstream.headers.get('content-type') || '';
    if (!type.startsWith('image/')) return res.status(415).end();
    const body = Buffer.from(await upstream.arrayBuffer());
    res.set('Content-Type', type);
    res.set('Cache-Control', 'public, max-age=604800');
    res.send(body);
  } catch (err) {
    console.error('Cover fetch failed:', err.message);
    res.status(502).end();
  }
});

// The browser measured the cover once; the answer is kept so no other device
// and no later visit has to measure it again.
function normalizeHexColor(value) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(value || '').trim());
  return m ? `#${m[1].toLowerCase()}` : null;
}

app.post('/api/books/:id/cover-color', (req, res) => {
  const color = normalizeHexColor(req.body && req.body.color);
  if (!color) return res.status(400).json({ error: 'Not a colour.' });
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });
  db.prepare('UPDATE books SET cover_color = ? WHERE id = ?').run(color, book.id);
  res.json({ ok: true, color });
});

// Remove a book.
// Deleting with ?scope=copy removes ONE copy of a title you own several of;
// anything else removes the title and all its copies. A title down to its last
// copy is removed outright either way.
app.delete('/api/books/:id', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });

  const copies = Math.max(1, Number(book.copies) || 1);
  if (req.query.scope === 'copy' && copies > 1) {
    db.prepare('UPDATE books SET copies = copies - 1 WHERE id = ?').run(req.params.id);
    return res.json({ book: getBookOrNull(req.params.id), removedCopy: true });
  }

  deleteStmt.run(req.params.id);
  res.status(204).end();
});

// Check a book out to a borrower. Also opens a new checkout_history row —
// the log of every borrow (used for "who's borrowed this and when").
app.post('/api/books/:id/checkout', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });

  // With multiple copies, "already checked out" only holds once EVERY copy is
  // out. The refusal names who has them and when each is due, so the user can
  // see why there's nothing left to lend.
  const hydrated = getBookOrNull(req.params.id);
  if (hydrated.available_count <= 0) {
    return res.status(409).json({
      error:
        hydrated.copies === 1
          ? `"${book.title}" is already checked out.`
          : `All ${hydrated.copies} copies of "${book.title}" are checked out.`,
      book: hydrated,
      currentLoans: hydrated.currentLoans,
    });
  }

  const borrower = (req.body.borrower || '').trim();
  if (!borrower) return res.status(400).json({ error: 'A borrower name is required.' });
  // Two kinds of loan: an open-ended 'standard' one with an optional due
  // date, and a 'temporary' one for a book being used for the day, which is
  // always due back today at a specific clock time.
  const kind = req.body.kind === 'temporary' ? 'temporary' : 'standard';
  let dueAt = (req.body.due_at || '').trim() || null;
  let dueTime = null;
  let classHour = null;

  if (kind === 'temporary') {
    // A class hour is shorthand for a return time: the caller names the
    // period, the server looks up when that period ends. This is the only
    // place the schedule is consulted, so a loan is never left holding a time
    // the schedule no longer agrees with.
    const wanted = Number(req.body.class_hour);
    if (Number.isInteger(wanted) && wanted >= 1 && wanted <= CLASS_HOUR_COUNT) {
      const schedule = classHoursFor(cleanLibrary(book.library));
      const match = schedule.find((h) => h.hour === wanted);
      if (!match) return res.status(400).json({ error: `There is no ${wanted}th class hour.` });
      classHour = wanted;
      dueTime = match.ends_at;
    } else {
      dueTime = cleanTimeOfDay(req.body.due_time);
    }
    if (!dueTime) {
      return res.status(400).json({ error: 'A return time (HH:MM) or a class hour is required for a temporary checkout.' });
    }
    dueAt = todayStr(); // temporary loans are always due back the same day
  }

  checkoutStmt.run(borrower, dueAt, dueTime, kind, req.params.id);
  db.prepare('UPDATE books SET class_hour = ? WHERE id = ?').run(classHour, req.params.id);
  insertCheckoutHistoryStmt.run(req.params.id, borrower, new Date().toISOString(), null, null, null, kind, dueTime, dueAt, classHour);
  res.json({ book: getBookOrNull(req.params.id) });
});

// Return a checked-out book. Closes out the open checkout_history row.
app.post('/api/books/:id/checkin', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });

  const hydrated = getBookOrNull(req.params.id);
  if (!hydrated.currentLoans.length) {
    return res.status(409).json({ error: `"${book.title}" isn't checked out.` });
  }

  // Several copies can be out to different people, so the caller says WHOSE
  // copy is coming back (loan_id). Falls back to the single open loan when
  // there's only one, so a one-copy return needs no extra information.
  const loanId = req.body.loan_id;
  const loan = loanId
    ? hydrated.currentLoans.find((l) => String(l.id) === String(loanId))
    : hydrated.currentLoans.length === 1
      ? hydrated.currentLoans[0]
      : null;

  if (!loan) {
    return res.status(400).json({
      error: 'Several copies are out — say which borrower is returning one.',
      currentLoans: hydrated.currentLoans,
    });
  }

  returnCheckoutHistoryStmt.run(new Date().toISOString(), loan.id);

  const after = getBookOrNull(req.params.id);
  if (!after.currentLoans.length) checkinStmt.run(req.params.id);

  res.json({ book: getBookOrNull(req.params.id), returned: loan });
});

// ---------- Borrower / checkout history ----------

// Manually log a past borrow (backfilling one that predates this feature, or
// one that never went through the live checkout/checkin flow).
app.post('/api/books/:id/checkout-history', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });

  const borrower = (req.body.borrower || '').trim();
  if (!borrower) return res.status(400).json({ error: 'A borrower name is required.' });
  const checkedOutAt = (req.body.checked_out_at || '').trim();
  if (!isValidDateStr(checkedOutAt)) {
    return res.status(400).json({ error: 'A valid checkout date is required.' });
  }
  const returnedAt = (req.body.returned_at || '').trim() || null;
  if (returnedAt && !isValidDateStr(returnedAt)) {
    return res.status(400).json({ error: 'Return date must be a valid date, or left blank.' });
  }
  if (returnedAt && returnedAt < checkedOutAt) {
    return res.status(400).json({ error: 'The return date can’t be before the checkout date.' });
  }
  const notes = (req.body.notes || '').toString().trim() || null;
  const rating = req.body.rating === null || req.body.rating === undefined || req.body.rating === '' ? null : Number(req.body.rating);
  if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
    return res.status(400).json({ error: 'rating must be an integer from 1 to 5 (or left blank).' });
  }

  insertCheckoutHistoryStmt.run(req.params.id, borrower, checkedOutAt, returnedAt, notes, rating, 'standard', null, null, null);
  res.status(201).json({ book: getBookOrNull(req.params.id) });
});

// Edit a checkout_history entry — dates, the borrower's notes, or their rating.
app.post('/api/books/:id/checkout-history/:historyId', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  const entry = findCheckoutHistoryStmt.get(req.params.historyId, req.params.id);
  if (!entry) return res.status(404).json({ error: 'Checkout entry not found' });

  const borrower = (req.body.borrower || '').trim();
  if (!borrower) return res.status(400).json({ error: 'A borrower name is required.' });
  const checkedOutAt = (req.body.checked_out_at || '').trim();
  if (!isValidDateStr(checkedOutAt)) {
    return res.status(400).json({ error: 'A valid checkout date is required.' });
  }
  const returnedAt = (req.body.returned_at || '').trim() || null;
  if (returnedAt && !isValidDateStr(returnedAt)) {
    return res.status(400).json({ error: 'Return date must be a valid date, or left blank.' });
  }
  if (returnedAt && returnedAt < checkedOutAt) {
    return res.status(400).json({ error: 'The return date can’t be before the checkout date.' });
  }
  const notes = (req.body.notes || '').toString().trim() || null;
  const rating = req.body.rating === null || req.body.rating === undefined || req.body.rating === '' ? null : Number(req.body.rating);
  if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
    return res.status(400).json({ error: 'rating must be an integer from 1 to 5 (or left blank).' });
  }

  updateCheckoutHistoryStmt.run(borrower, checkedOutAt, returnedAt, notes, rating, req.params.historyId);
  res.json({ book: getBookOrNull(req.params.id) });
});

// Delete a checkout_history entry (e.g. logged by mistake).
app.delete('/api/books/:id/checkout-history/:historyId', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  const entry = findCheckoutHistoryStmt.get(req.params.historyId, req.params.id);
  if (!entry) return res.status(404).json({ error: 'Checkout entry not found' });

  deleteCheckoutHistoryStmt.run(req.params.historyId);
  res.json({ book: getBookOrNull(req.params.id) });
});

// Set a book's reading status: unread / reading / read.
// Moving into "reading" records a start date. Moving from "reading" into
// "read" closes out a reading_sessions row (start date, finish date, and
// duration) that powers the Reading Stats page. Skipping straight from
// "unread" to "read" (no start date available) just updates the status —
// there's nothing to compute a pace/duration data point from.
app.post('/api/books/:id/status', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });

  const status = req.body.status;
  if (!['unread', 'reading', 'read'].includes(status)) {
    return res.status(400).json({ error: 'status must be unread, reading, or read.' });
  }

  if (status === book.reading_status) {
    return res.json({ book: getBookOrNull(req.params.id) });
  }

  if (status === 'reading') {
    setReadingStatusStmt.run('reading', todayStr(), req.params.id);
  } else if (status === 'read') {
    if (book.reading_status === 'reading' && book.reading_started_at) {
      const finishedAt = todayStr();
      const duration = daysBetween(book.reading_started_at, finishedAt);
      insertSessionStmt.run(req.params.id, book.reading_started_at, finishedAt, duration);
    }
    setReadingStatusStmt.run('read', null, req.params.id);
  } else {
    // back to unread — clears any in-progress start date without logging a session
    setReadingStatusStmt.run('unread', null, req.params.id);
  }

  // Keep the legacy is_read flag in sync for any old data paths.
  db.prepare('UPDATE books SET is_read = ? WHERE id = ?').run(status === 'read' ? 1 : 0, req.params.id);

  res.json({ book: getBookOrNull(req.params.id) });
});

// Edit the start date of a book currently marked "Reading" — in case the
// user forgot to flip the toggle on the day they actually started.
app.post('/api/books/:id/reading-started', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });
  if (book.reading_status !== 'reading') {
    return res.status(409).json({ error: 'This book isn’t currently marked "Reading".' });
  }
  const startedAt = (req.body.started_at || '').trim();
  if (!isValidDateStr(startedAt)) {
    return res.status(400).json({ error: 'A valid start date is required.' });
  }
  if (startedAt > todayStr()) {
    return res.status(400).json({ error: 'The start date can’t be in the future.' });
  }
  setReadingStartedStmt.run(startedAt, req.params.id);
  res.json({ book: getBookOrNull(req.params.id) });
});

// Edit a completed reading session's start/finish dates (e.g. correcting a
// mistake) — recomputes its duration. Works on any past session, not just
// the most recent one.
app.post('/api/books/:id/sessions/:sessionId', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  const session = findSessionStmt.get(req.params.sessionId, req.params.id);
  if (!session) return res.status(404).json({ error: 'Reading session not found' });

  const startedAt = (req.body.started_at || '').trim();
  const finishedAt = (req.body.finished_at || '').trim();
  if (!isValidDateStr(startedAt) || !isValidDateStr(finishedAt)) {
    return res.status(400).json({ error: 'Valid start and finish dates are required.' });
  }
  if (finishedAt < startedAt) {
    return res.status(400).json({ error: 'The finish date can’t be before the start date.' });
  }
  if (finishedAt > todayStr()) {
    return res.status(400).json({ error: 'The finish date can’t be in the future.' });
  }

  const duration = daysBetween(startedAt, finishedAt);
  updateSessionStmt.run(startedAt, finishedAt, duration, req.params.sessionId);
  res.json({ book: getBookOrNull(req.params.id) });
});

// Log an additional reading session by hand — for backfilling a re-read (or
// any past read that was never tracked through the status toggle). A book
// can accumulate any number of these over time.
app.post('/api/books/:id/sessions', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });

  const startedAt = (req.body.started_at || '').trim();
  const finishedAt = (req.body.finished_at || '').trim();
  if (!isValidDateStr(startedAt) || !isValidDateStr(finishedAt)) {
    return res.status(400).json({ error: 'Valid start and finish dates are required.' });
  }
  if (finishedAt < startedAt) {
    return res.status(400).json({ error: 'The finish date can’t be before the start date.' });
  }
  if (finishedAt > todayStr()) {
    return res.status(400).json({ error: 'The finish date can’t be in the future.' });
  }

  const duration = daysBetween(startedAt, finishedAt);
  insertSessionStmt.run(req.params.id, startedAt, finishedAt, duration);
  res.json({ book: getBookOrNull(req.params.id) });
});

// Delete a logged reading session (e.g. one added by mistake).
app.delete('/api/books/:id/sessions/:sessionId', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  const session = findSessionStmt.get(req.params.sessionId, req.params.id);
  if (!session) return res.status(404).json({ error: 'Reading session not found' });

  deleteSessionStmt.run(req.params.sessionId);
  res.json({ book: getBookOrNull(req.params.id) });
});

// Rate a book (1-5 stars, or null to clear).
app.post('/api/books/:id/rating', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });
  const rating = req.body.rating === null || req.body.rating === undefined ? null : Number(req.body.rating);
  if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
    return res.status(400).json({ error: 'rating must be an integer from 1 to 5 (or null).' });
  }
  setRatingStmt.run(rating, req.params.id);
  res.json({ book: getBookOrNull(req.params.id) });
});

// Save free-form notes/comments about a book.
app.post('/api/books/:id/notes', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });
  setNotesStmt.run((req.body.notes || '').toString(), req.params.id);
  res.json({ book: getBookOrNull(req.params.id) });
});

// Manually set/override a book's genre + fiction/nonfiction classification.
app.post('/api/books/:id/genre', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });
  const genre = (req.body.genre || '').trim() || null;
  const fictionType = ['Fiction', 'Nonfiction', 'Unknown'].includes(req.body.fiction_type)
    ? req.body.fiction_type
    : 'Unknown';
  setGenreStmt.run(genre, fictionType, req.params.id);
  res.json({ book: getBookOrNull(req.params.id) });
});

// Replace (or clear) a book's cover image — either a pasted image URL or a
// data: URL from an uploaded file (the client downsizes it before sending).
app.post('/api/books/:id/cover', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });
  const coverUrl = (req.body.cover_url || '').toString().trim();
  if (coverUrl.length > 6_000_000) {
    return res.status(413).json({ error: 'That image is too large — try a smaller one.' });
  }
  setCoverStmt.run(coverUrl || null, req.params.id);
  res.json({ book: getBookOrNull(req.params.id) });
});

// ---------- Shelves ----------

// List all shelves in a library, with how many books are on each.
app.get('/api/shelves', (req, res) => {
  res.json(listShelvesStmt.all(cleanLibrary(req.query.library)));
});

// Create a new (empty) shelf in a library.
app.post('/api/shelves', (req, res) => {
  const name = (req.body.name || '').trim();
  const library = cleanLibrary(req.body.library);
  if (!name) return res.status(400).json({ error: 'A shelf name is required.' });

  const existing = findShelfByNameStmt.get(name, library);
  if (existing) return res.status(200).json({ shelf: existing, duplicate: true });

  const info = insertShelfStmt.run(name, library);
  res.status(201).json({ shelf: findShelfByIdStmt.get(info.lastInsertRowid), duplicate: false });
});

// Delete a shelf (books on it are untouched, just un-shelved).
app.delete('/api/shelves/:id', (req, res) => {
  const info = deleteShelfStmt.run(req.params.id);
  if (info.changes === 0) return res.status(404).json({ error: 'Not found' });
  res.status(204).end();
});

// Add a book to a shelf.
app.post('/api/books/:id/shelves', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  const shelfId = Number(req.body.shelf_id);
  const shelf = findShelfByIdStmt.get(shelfId);
  if (!shelf) return res.status(404).json({ error: 'Shelf not found' });

  addBookToShelfStmt.run(req.params.id, shelfId);
  res.json({ book: getBookOrNull(req.params.id) });
});

// Remove a book from a shelf.
app.delete('/api/books/:id/shelves/:shelfId', (req, res) => {
  if (!findByIdStmt.get(req.params.id)) return res.status(404).json({ error: 'Book not found' });
  removeBookFromShelfStmt.run(req.params.id, req.params.shelfId);
  res.json({ book: getBookOrNull(req.params.id) });
});

// ---------- Tags ----------

// List all tags in a library, with how many books use each.
app.get('/api/tags', (req, res) => {
  res.json(listTagsStmt.all(cleanLibrary(req.query.library)));
});

// Add a tag to a book (creates the tag if it doesn't exist yet, scoped to
// the book's own library).
app.post('/api/books/:id/tags', (req, res) => {
  const book = findByIdStmt.get(req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  const tag = findOrCreateTag(req.body.tag || '', book.library);
  if (!tag) return res.status(400).json({ error: 'A tag name is required.' });

  addBookTagStmt.run(req.params.id, tag.id);
  res.json({ book: getBookOrNull(req.params.id) });
});

// Remove a tag from a book.
app.delete('/api/books/:id/tags/:tagId', (req, res) => {
  if (!findByIdStmt.get(req.params.id)) return res.status(404).json({ error: 'Book not found' });
  removeBookTagStmt.run(req.params.id, req.params.tagId);
  res.json({ book: getBookOrNull(req.params.id) });
});

// ---------- Genres ----------

app.get('/api/genres', (req, res) => {
  const lib = cleanLibrary(req.query.library);
  res.json(lib === 'all' ? listGenresAllLibrariesStmt.all() : listGenresStmt.all(lib));
});

// ---------- Libraries ----------

// List every library, each with how many books it holds — for the "Select
// Library" pickers (Libraries page, Add a Book, Checkout) and the "Add new
// library" flow.
// How many spines a little bookcase draws before it stops.
const MINI_SPINE_LIMIT = 16;

app.get('/api/libraries', (req, res) => {
  const libs = listLibrariesWithCounts();
  // Each library is drawn as a little bookcase in the gallery, so send a
  // handful of its books along — just enough to raise spines from. One
  // query for the lot rather than one per library: the gallery is the
  // first thing the app asks for, and it must not get slower or more
  // fragile as libraries are added.
  try {
    const spines = db
      .prepare('SELECT id, isbn, title, page_count, height_cm, cover_color, library FROM books ORDER BY added_at DESC')
      .all();
    const byLibrary = new Map();
    for (const row of spines) {
      const list = byLibrary.get(row.library) || [];
      if (list.length < MINI_SPINE_LIMIT) list.push(row);
      byLibrary.set(row.library, list);
    }
    libs.forEach((lib) => { lib.spines = byLibrary.get(lib.slug) || []; });
  } catch (err) {
    // The gallery is still useful without the little bookcases, so a
    // failure here must never cost the user their list of libraries.
    libs.forEach((lib) => { lib.spines = []; });
  }
  res.json(libs);
});

// Create a new library. The slug is derived from the name and guaranteed
// unique (appending "-2", "-3", … on a collision).
app.post('/api/libraries', (req, res) => {
  const name = (req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'A library name is required.' });
  if (name.length > 60) return res.status(400).json({ error: 'That name is too long.' });

  const icon = (req.body.icon || '').trim().slice(0, 4) || '📚';
  const slug = uniqueLibrarySlug(name);
  const sortOrder = ((maxLibrarySortOrderStmt.get().m) || 0) + 1;

  insertLibraryStmt.run(slug, name, icon, sortOrder);
  res.status(201).json({ library: findLibraryBySlugStmt.get(slug) });
});

// Look up a book by ISBN within one library — used by Checkout's
// scan-to-find (the library is already chosen there, so there's no
// duplicate-library ambiguity the way there is on Add a Book).
app.get('/api/books/by-isbn/:isbn', (req, res) => {
  const isbn = normalizeIsbn(req.params.isbn);
  const library = cleanLibrary(req.query.library);
  const book = findByIsbnStmt.get(isbn);
  if (!book || (library !== 'all' && book.library !== library)) {
    return res.status(404).json({ error: `No book with ISBN ${isbn} in this library.`, isbn });
  }
  res.json({ book: getBookOrNull(book.id) });
});

// ---------- Home dashboard ----------

app.get('/api/home-summary', (req, res) => {
  // Each section's library filter is independent (defaults to "all" —
  // across every library — when not given), while the KPI tiles up top
  // always reflect the whole collection regardless of either filter.
  const readingLib = req.query.readingLib ? cleanLibrary(req.query.readingLib) : 'all';
  const addedLib = req.query.addedLib ? cleanLibrary(req.query.addedLib) : 'all';

  const totalBooks = db.prepare('SELECT COUNT(*) AS n FROM books').get().n;
  const currentlyReading = db.prepare(`SELECT COUNT(*) AS n FROM books WHERE reading_status = 'reading'`).get().n;
  const checkedOut = db.prepare(`SELECT COUNT(*) AS n FROM books WHERE status = 'checked_out'`).get().n;
  const totalLibraries = db.prepare('SELECT COUNT(*) AS n FROM libraries').get().n;

  const recentlyAdded = (
    addedLib === 'all'
      ? db.prepare('SELECT * FROM books ORDER BY added_at DESC LIMIT 8').all()
      : db.prepare('SELECT * FROM books WHERE library = ? ORDER BY added_at DESC LIMIT 8').all(addedLib)
  ).map(hydrateBook);

  const currentlyReadingBooks = (
    readingLib === 'all'
      ? db.prepare(`SELECT * FROM books WHERE reading_status = 'reading' ORDER BY reading_started_at DESC LIMIT 8`).all()
      : db
          .prepare(`SELECT * FROM books WHERE reading_status = 'reading' AND library = ? ORDER BY reading_started_at DESC LIMIT 8`)
          .all(readingLib)
  ).map(hydrateBook);

  // ---- What the new Home page needs on top of the tiles ----
  // Each library is drawn as a little bookcase, so it needs enough of its
  // books to draw spines from, plus its own counts. And the "coming back
  // today" strip needs every open loan that is due today or already late.
  const MINI_SPINES = 16;
  const libraryRows = db.prepare('SELECT slug, name, icon FROM libraries ORDER BY sort_order, name').all();
  const libraries = libraryRows.map((lib) => {
    const counts = db
      .prepare(
        `SELECT COUNT(*) AS titles, COALESCE(SUM(COALESCE(copies, 1)), 0) AS copies
           FROM books WHERE library = ?`
      )
      .get(lib.slug);
    const shelves = db.prepare('SELECT COUNT(*) AS n FROM shelves WHERE library = ?').get(lib.slug).n;
    const out = db
      .prepare(
        `SELECT COUNT(*) AS n FROM checkout_history h
           JOIN books b ON b.id = h.book_id
          WHERE h.returned_at IS NULL AND b.library = ?`
      )
      .get(lib.slug).n;
    const overdue = db
      .prepare(
        `SELECT COUNT(*) AS n FROM checkout_history h
           JOIN books b ON b.id = h.book_id
          WHERE h.returned_at IS NULL AND b.library = ?
            AND h.due_at IS NOT NULL AND date(h.due_at) < date('now','localtime')`
      )
      .get(lib.slug).n;
    const spines = db
      .prepare(
        `SELECT id, isbn, title, page_count, height_cm, cover_color FROM books WHERE library = ? ORDER BY added_at DESC LIMIT ?`
      )
      .all(lib.slug, MINI_SPINES);
    return {
      slug: lib.slug,
      name: lib.name,
      icon: lib.icon,
      titles: counts.titles,
      copies: counts.copies,
      shelves,
      out,
      overdue,
      spines,
    };
  });

  const openLoans = db
    .prepare(
      `SELECT h.id AS loan_id, h.borrower, h.checked_out_at, h.due_at, h.due_time, h.checkout_kind,
              b.id AS book_id, b.title, b.authors, b.cover_url, b.library
         FROM checkout_history h
         JOIN books b ON b.id = h.book_id
        WHERE h.returned_at IS NULL
        ORDER BY (h.due_at IS NULL), h.due_at`
    )
    .all();
  const today = new Date().toISOString().slice(0, 10);
  const comingBack = openLoans
    .map((loan) => {
      const due = loan.due_at ? String(loan.due_at).slice(0, 10) : null;
      const late = due ? due < today : false;
      const daysLate = late ? Math.round((Date.parse(today) - Date.parse(due)) / 86400000) : 0;
      return { ...loan, overdue: late, days_late: daysLate, due_today: due === today };
    })
    .filter((loan) => loan.overdue || loan.due_today);

  const totals = {
    titles: totalBooks,
    copies: db.prepare('SELECT COALESCE(SUM(COALESCE(copies, 1)), 0) AS n FROM books').get().n,
    out: db.prepare('SELECT COUNT(*) AS n FROM checkout_history WHERE returned_at IS NULL').get().n,
    overdue: comingBack.filter((l) => l.overdue).length,
    libraries: totalLibraries,
  };

  res.json({
    totalBooks,
    currentlyReading,
    checkedOut,
    totalLibraries,
    recentlyAdded,
    currentlyReadingBooks,
    libraries,
    comingBack,
    totals,
  });
});

// ---------- Reading Stats ----------

// Pace buckets, in pages/day. Same thresholds used everywhere pace is bucketed.
const PACE_FAST_MIN = 40; // pages/day and above = fast
const PACE_MODERATE_MIN = 15; // pages/day and above (below fast) = moderate

function paceBucket(pages, durationDays) {
  if (!pages || pages <= 0) return 'unknown';
  const effectiveDays = Math.max(1, durationDays);
  const pace = pages / effectiveDays;
  if (pace >= PACE_FAST_MIN) return 'fast';
  if (pace >= PACE_MODERATE_MIN) return 'moderate';
  return 'slow';
}

function pageLengthBucket(pages) {
  if (!pages || pages <= 0) return 'unknown';
  if (pages < 300) return 'under300';
  if (pages < 500) return '300to499';
  return '500plus';
}

// Fetch every completed reading session for one library, joined with the
// book's current metadata (tags/genre/authors/page_count), optionally
// restricted to a finished_at date range.
function completedSessions({ from, to, library } = {}) {
  const lib = cleanLibrary(library);
  const where = [];
  const params = [];
  if (lib !== 'all') {
    where.push('b.library = ?');
    params.push(lib);
  }
  if (from) {
    where.push('rs.finished_at >= ?');
    params.push(from);
  }
  if (to) {
    where.push('rs.finished_at <= ?');
    params.push(to);
  }
  let sql = `
    SELECT rs.id AS session_id, rs.started_at, rs.finished_at, rs.duration_days,
           b.id AS book_id, b.title, b.authors, b.page_count, b.genre, b.fiction_type
    FROM reading_sessions rs
    JOIN books b ON b.id = rs.book_id
  `;
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY rs.finished_at ASC';
  const sessions = db.prepare(sql).all(...params);

  const tagStmt = db.prepare(`
    SELECT t.name FROM tags t JOIN book_tags bt ON bt.tag_id = t.id WHERE bt.book_id = ?
  `);
  return sessions.map((s) => ({ ...s, tags: tagStmt.all(s.book_id).map((t) => t.name) }));
}

function buildStats({ from, to, library } = {}) {
  const sessions = completedSessions({ from, to, library });

  const totals = {
    booksRead: sessions.length,
    pagesRead: sessions.reduce((sum, s) => sum + (s.page_count || 0), 0),
  };

  // Books & pages by tag (top 12, rest folded into "Other").
  const tagMap = new Map();
  for (const s of sessions) {
    const tags = s.tags.length ? s.tags : ['Untagged'];
    for (const t of tags) {
      const cur = tagMap.get(t) || { tag: t, books: 0, pages: 0 };
      cur.books += 1;
      cur.pages += s.page_count || 0;
      tagMap.set(t, cur);
    }
  }
  let byTag = [...tagMap.values()].sort((a, b) => b.books - a.books);
  let byTagDropped = 0;
  if (byTag.length > 12) {
    byTagDropped = byTag.length - 12;
    byTag = byTag.slice(0, 12);
  }

  // Pace buckets.
  const pace = { slow: 0, moderate: 0, fast: 0, unknown: 0 };
  for (const s of sessions) pace[paceBucket(s.page_count, s.duration_days)] += 1;

  // Page-length buckets.
  const pageLength = { under300: 0, '300to499': 0, '500plus': 0, unknown: 0 };
  for (const s of sessions) pageLength[pageLengthBucket(s.page_count)] += 1;

  // Fiction vs nonfiction.
  const fictionType = { Fiction: 0, Nonfiction: 0, Unknown: 0 };
  for (const s of sessions) {
    const key = ['Fiction', 'Nonfiction'].includes(s.fiction_type) ? s.fiction_type : 'Unknown';
    fictionType[key] += 1;
  }

  // Books per genre.
  const genreMap = new Map();
  for (const s of sessions) {
    const g = s.genre || 'Unclassified';
    genreMap.set(g, (genreMap.get(g) || 0) + 1);
  }
  const byGenre = [...genreMap.entries()]
    .map(([genre, count]) => ({ genre, count }))
    .sort((a, b) => b.count - a.count);

  // Top authors (top 10).
  const authorMap = new Map();
  for (const s of sessions) {
    const a = s.authors || 'Unknown author';
    authorMap.set(a, (authorMap.get(a) || 0) + 1);
  }
  let topAuthors = [...authorMap.entries()]
    .map(([author, count]) => ({ author, count }))
    .sort((a, b) => b.count - a.count);
  const topAuthorsDropped = Math.max(0, topAuthors.length - 10);
  topAuthors = topAuthors.slice(0, 10);

  // Books & pages read over time (by month).
  const monthMap = new Map();
  for (const s of sessions) {
    const month = s.finished_at.slice(0, 7); // YYYY-MM
    const cur = monthMap.get(month) || { month, books: 0, pages: 0 };
    cur.books += 1;
    cur.pages += s.page_count || 0;
    monthMap.set(month, cur);
  }
  const overTime = [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month));

  // Ratings — all-time, not date-scoped (a rating has no date of its own).
  const lib = cleanLibrary(library);
  const ratedBooks =
    lib === 'all'
      ? db.prepare(`SELECT rating FROM books WHERE reading_status = 'read' AND rating IS NOT NULL`).all()
      : db.prepare(`SELECT rating FROM books WHERE reading_status = 'read' AND rating IS NOT NULL AND library = ?`).all(lib);
  const ratingDistribution = [1, 2, 3, 4, 5].map((r) => ({
    rating: r,
    count: ratedBooks.filter((b) => b.rating === r).length,
  }));
  const avgRating = ratedBooks.length
    ? ratedBooks.reduce((sum, b) => sum + b.rating, 0) / ratedBooks.length
    : null;

  return {
    range: { from: from || null, to: to || null },
    totals: { ...totals, avgRating, ratedCount: ratedBooks.length },
    byTag,
    byTagDropped,
    pace,
    pageLength,
    fictionType,
    byGenre,
    topAuthors,
    topAuthorsDropped,
    overTime,
    ratingDistribution,
  };
}

app.get('/api/stats', (req, res) => {
  const from = (req.query.from || '').trim() || null;
  const to = (req.query.to || '').trim() || null;
  res.json(buildStats({ from, to, library: req.query.library }));
});

// Years that have at least one completed reading session in a library (or
// every library, for "all"), for the Wrapped picker.
app.get('/api/stats/years', (req, res) => {
  const lib = cleanLibrary(req.query.library);
  const rows =
    lib === 'all'
      ? db.prepare(`SELECT DISTINCT substr(rs.finished_at, 1, 4) AS year FROM reading_sessions rs ORDER BY year DESC`).all()
      : db
          .prepare(
            `SELECT DISTINCT substr(rs.finished_at, 1, 4) AS year FROM reading_sessions rs JOIN books b ON b.id = rs.book_id WHERE b.library = ? ORDER BY year DESC`
          )
          .all(lib);
  res.json(rows.map((r) => Number(r.year)));
});

// A single year's "Wrapped" summary, plus a year-by-year comparison series
// across every year that has data (so years can be compared side by side).
app.get('/api/stats/wrapped', (req, res) => {
  const year = (req.query.year || '').trim();
  const library = cleanLibrary(req.query.library);
  if (!year || !/^\d{4}$/.test(year)) {
    return res.status(400).json({ error: 'A 4-digit year is required.' });
  }

  const yearStats = buildStats({ from: `${year}-01-01`, to: `${year}-12-31`, library });

  const topGenre = yearStats.byGenre[0] || null;
  const topAuthor = yearStats.topAuthors[0] || null;

  const yearSessions = completedSessions({ from: `${year}-01-01`, to: `${year}-12-31`, library });
  let fastestBook = null;
  let longestBook = null;
  for (const s of yearSessions) {
    if (s.page_count) {
      const pace = s.page_count / Math.max(1, s.duration_days);
      if (!fastestBook || pace > fastestBook.pace) {
        fastestBook = { title: s.title, pace: Math.round(pace * 10) / 10 };
      }
      if (!longestBook || s.page_count > longestBook.page_count) {
        longestBook = { title: s.title, page_count: s.page_count };
      }
    }
  }

  const allYearsRows =
    library === 'all'
      ? db
          .prepare(
            `SELECT substr(rs.finished_at, 1, 4) AS year, COUNT(*) AS books, SUM(COALESCE(b.page_count, 0)) AS pages
             FROM reading_sessions rs JOIN books b ON b.id = rs.book_id GROUP BY year ORDER BY year ASC`
          )
          .all()
      : db
          .prepare(
            `SELECT substr(rs.finished_at, 1, 4) AS year, COUNT(*) AS books, SUM(COALESCE(b.page_count, 0)) AS pages
             FROM reading_sessions rs JOIN books b ON b.id = rs.book_id WHERE b.library = ? GROUP BY year ORDER BY year ASC`
          )
          .all(library);

  res.json({
    year: Number(year),
    totals: yearStats.totals,
    topGenre,
    topAuthor,
    fastestBook,
    longestBook,
    pace: yearStats.pace,
    allYears: allYearsRows.map((r) => ({ year: Number(r.year), books: r.books, pages: r.pages })),
  });
});

// ---------- Checkout / borrower stats (mirrors Reading Stats, but for who's
// borrowed what — powers the "Reading Stats" tab on the Checkout page) ----------

function buildCheckoutStats({ from, to, library } = {}) {
  const lib = cleanLibrary(library);
  const where = [];
  const params = [];
  if (lib !== 'all') {
    where.push('b.library = ?');
    params.push(lib);
  }
  if (from) {
    where.push('ch.checked_out_at >= ?');
    params.push(from);
  }
  if (to) {
    where.push('ch.checked_out_at <= ?');
    params.push(to + 'T23:59:59');
  }
  let sql = `
    SELECT ch.id, ch.borrower, ch.checked_out_at, ch.returned_at, ch.notes, ch.rating,
           ch.checkout_kind, ch.due_time,
           b.id AS book_id, b.title, b.authors
    FROM checkout_history ch
    JOIN books b ON b.id = ch.book_id
  `;
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY ch.checked_out_at ASC';
  const entries = db.prepare(sql).all(...params);

  const totalCheckouts = entries.length;
  const distinctBorrowers = new Set(entries.map((e) => e.borrower.toLowerCase())).size;
  const currentlyOut = entries.filter((e) => !e.returned_at).length;

  // Temporary (same-day) loans are counted separately from long-term ones —
  // a book used in the room for an afternoon says something quite different
  // about a collection than one lent out for a month. Rows predating the
  // feature have no kind recorded and are long-term by definition.
  const temporaryCheckouts = entries.filter((e) => e.checkout_kind === 'temporary').length;
  const standardCheckouts = totalCheckouts - temporaryCheckouts;
  const temporaryOut = entries.filter((e) => !e.returned_at && e.checkout_kind === 'temporary').length;

  const borrowerMap = new Map();
  for (const e of entries) {
    const key = e.borrower.trim();
    const cur = borrowerMap.get(key.toLowerCase()) || { borrower: key, count: 0 };
    cur.count += 1;
    borrowerMap.set(key.toLowerCase(), cur);
  }
  let topBorrowers = [...borrowerMap.values()].sort((a, b) => b.count - a.count);
  const topBorrowersDropped = Math.max(0, topBorrowers.length - 10);
  topBorrowers = topBorrowers.slice(0, 10);

  const bookMap = new Map();
  for (const e of entries) {
    const cur = bookMap.get(e.book_id) || { book_id: e.book_id, title: e.title, authors: e.authors, count: 0 };
    cur.count += 1;
    bookMap.set(e.book_id, cur);
  }
  let mostBorrowedBooks = [...bookMap.values()].sort((a, b) => b.count - a.count);
  const mostBorrowedBooksDropped = Math.max(0, mostBorrowedBooks.length - 10);
  mostBorrowedBooks = mostBorrowedBooks.slice(0, 10);

  const monthMap = new Map();
  for (const e of entries) {
    const month = e.checked_out_at.slice(0, 7);
    monthMap.set(month, (monthMap.get(month) || 0) + 1);
  }
  const overTime = [...monthMap.entries()].map(([month, count]) => ({ month, count })).sort((a, b) => a.month.localeCompare(b.month));

  const rated = entries.filter((e) => e.rating !== null && e.rating !== undefined);
  const ratingDistribution = [1, 2, 3, 4, 5].map((r) => ({ rating: r, count: rated.filter((e) => e.rating === r).length }));
  const avgRating = rated.length ? rated.reduce((sum, e) => sum + e.rating, 0) / rated.length : null;

  return {
    range: { from: from || null, to: to || null },
    totals: { totalCheckouts, distinctBorrowers, currentlyOut, avgRating, ratedCount: rated.length,
              temporaryCheckouts, standardCheckouts, temporaryOut },
    topBorrowers,
    topBorrowersDropped,
    mostBorrowedBooks,
    mostBorrowedBooksDropped,
    overTime,
    ratingDistribution,
  };
}

app.get('/api/checkout-stats', (req, res) => {
  const from = (req.query.from || '').trim() || null;
  const to = (req.query.to || '').trim() || null;
  res.json(buildCheckoutStats({ from, to, library: req.query.library }));
});

// ---------- Book nooks ----------
// The models are not in this repo and never will be: they live in R2, and the
// only thing that writes to that bucket is tools/bake-nooks.mjs. Two objects
// exist per nook — the master the user uploaded, and a shelf-size bake beside
// it under web/. The shelf draws the bake; opening a nook full-size streams
// the master. Nothing is ever served straight from the bucket, so the bucket
// stays private and the masters cannot be hot-linked.
//
// The Worker build gets this for free through an R2 binding. Here on a plain
// VPS there is no binding, so the request is signed by hand against R2's
// S3-compatible endpoint — sixty lines of crypto rather than the AWS SDK,
// which is the same trade this file already makes for .xlsx and body parsing.
const crypto = require('crypto');

const R2 = {
  account: process.env.R2_ACCOUNT_ID || '',
  bucket: process.env.R2_BUCKET || 'shelves-photos',
  key: process.env.R2_ACCESS_KEY_ID || '',
  secret: process.env.R2_SECRET_ACCESS_KEY || ''
};
const R2_READY = !!(R2.account && R2.key && R2.secret);

const EMPTY_SHA256 = crypto.createHash('sha256').update('').digest('hex');

function hmac(key, msg) { return crypto.createHmac('sha256', key).update(msg).digest(); }

/* A SigV4 GET. R2 uses region "auto" and service "s3". */
function signedR2Url(objectKey) {
  const host = `${R2.account}.r2.cloudflarestorage.com`;
  const stamp = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');   // 20260918T034500Z
  const day = stamp.slice(0, 8);
  const uri = '/' + [R2.bucket, ...objectKey.split('/')].map(encodeURIComponent).join('/');
  const headers = `host:${host}\nx-amz-content-sha256:${EMPTY_SHA256}\nx-amz-date:${stamp}\n`;
  const signed = 'host;x-amz-content-sha256;x-amz-date';
  const canonical = ['GET', uri, '', headers, signed, EMPTY_SHA256].join('\n');
  const scope = `${day}/auto/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope,
                  crypto.createHash('sha256').update(canonical).digest('hex')].join('\n');
  let k = hmac('AWS4' + R2.secret, day);
  k = hmac(k, 'auto'); k = hmac(k, 's3'); k = hmac(k, 'aws4_request');
  const signature = crypto.createHmac('sha256', k).update(toSign).digest('hex');
  return {
    url: `https://${host}${uri}`,
    headers: {
      'x-amz-date': stamp,
      'x-amz-content-sha256': EMPTY_SHA256,
      Authorization: `AWS4-HMAC-SHA256 Credential=${R2.key}/${scope}, SignedHeaders=${signed}, Signature=${signature}`
    }
  };
}

/* '3d-models/foo.glb' -> '3d-models/web/foo.glb'. The bake script writes the
   web version beside the master under exactly this name, so the mapping is a
   rule rather than a second column to keep in step. */
function webKeyFor(objectKey) {
  const i = objectKey.lastIndexOf('/');
  return i < 0 ? 'web/' + objectKey : objectKey.slice(0, i) + '/web/' + objectKey.slice(i + 1);
}

const findNookModelStmt = db.prepare('SELECT * FROM nook_models WHERE slug = ?');
const listNookModelsStmt = db.prepare(
  'SELECT * FROM nook_models ORDER BY sort_order ASC, name COLLATE NOCASE ASC'
);
const listPlacementsStmt = db.prepare(
  `SELECT p.id, p.library, p.position, p.model_id, m.slug, m.name, m.aspect, m.glow,
          m.master_bytes, m.web_bytes
     FROM nook_placements p
     JOIN nook_models m ON m.id = p.model_id
    WHERE p.library = ?
    ORDER BY p.position ASC, p.id ASC`
);

async function streamModel(res, objectKey, { immutable = true } = {}) {
  /* An escape hatch for working on the app without R2 credentials: point
     NOOK_MODELS_DIR at a folder laid out like the bucket and the models are
     read off disk instead. Never used in the Worker build, which has the
     binding, and never the deployed path here either. */
  if (process.env.NOOK_MODELS_DIR) {
    const fs = require('fs');
    const safe = objectKey.split('/').filter((p) => p && p !== '..').join(path.sep);
    const file = path.join(process.env.NOOK_MODELS_DIR, safe);
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'No such model file.' });
    res.setHeader('Content-Type', 'model/gltf-binary');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Content-Length', String(fs.statSync(file).size));
    return fs.createReadStream(file).pipe(res);
  }
  if (!R2_READY) {
    return res.status(503).json({
      error: 'Models are served from R2. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and ' +
             'R2_SECRET_ACCESS_KEY (the Workers build uses its binding instead).'
    });
  }
  let upstream;
  try {
    const signed = signedR2Url(objectKey);
    upstream = await fetch(signed.url, { headers: signed.headers });
  } catch (err) {
    return res.status(502).json({ error: 'Could not reach the model store.' });
  }
  if (!upstream.ok) {
    return res.status(upstream.status === 404 ? 404 : 502)
      .json({ error: upstream.status === 404 ? 'No such model file.' : 'The model store refused.' });
  }
  res.setHeader('Content-Type', 'model/gltf-binary');
  res.setHeader('Cache-Control', immutable
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=3600');
  const len = upstream.headers.get('content-length');
  if (len) res.setHeader('Content-Length', len);
  const etag = upstream.headers.get('etag');
  if (etag) res.setHeader('ETag', etag);
  const buf = Buffer.from(await upstream.arrayBuffer());
  res.end(buf);
}

// The shelf version — about a megabyte, and what every nook on a shelf loads.
app.get('/api/nooks/:slug/model.glb', async (req, res) => {
  const model = findNookModelStmt.get(req.params.slug);
  if (!model) return res.status(404).json({ error: 'No such nook.' });
  await streamModel(res, webKeyFor(model.object_key));
});

// The master — sixty-odd megabytes, and only ever fetched when a nook is
// opened full-size, which is the one view where the difference is visible.
app.get('/api/nooks/:slug/master.glb', async (req, res) => {
  const model = findNookModelStmt.get(req.params.slug);
  if (!model) return res.status(404).json({ error: 'No such nook.' });
  await streamModel(res, model.object_key);
});

app.get('/api/nooks', (req, res) => {
  const library = cleanLibrary(req.query.library);
  res.json({
    library,
    models: listNookModelsStmt.all(),
    placements: listPlacementsStmt.all(library)
  });
});

app.post('/api/nooks/placements', (req, res) => {
  const library = cleanLibrary(req.body.library);
  const slug = String(req.body.slug || '').trim();
  const model = findNookModelStmt.get(slug);
  if (!model) return res.status(400).json({ error: 'No such nook.' });
  const position = Math.max(0, Math.round(Number(req.body.position) || 0));
  const info = db.prepare(
    'INSERT INTO nook_placements (library, model_id, position) VALUES (?, ?, ?)'
  ).run(library, model.id, position);
  res.json({ library, placements: listPlacementsStmt.all(library), id: info.lastInsertRowid });
});

app.post('/api/nooks/placements/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM nook_placements WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'No such placement.' });
  const position = Math.max(0, Math.round(Number(req.body.position) || 0));
  db.prepare('UPDATE nook_placements SET position = ? WHERE id = ?').run(position, row.id);
  res.json({ library: row.library, placements: listPlacementsStmt.all(row.library) });
});

app.delete('/api/nooks/placements/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM nook_placements WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'No such placement.' });
  db.prepare('DELETE FROM nook_placements WHERE id = ?').run(row.id);
  res.json({ library: row.library, placements: listPlacementsStmt.all(row.library) });
});

app.listen(PORT, () => {
  console.log(`📚 Personal library server running at http://localhost:${PORT}`);
});
