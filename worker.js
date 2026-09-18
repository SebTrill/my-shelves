// Personal Library Barcode Scanner — worker.js
// Cloudflare Workers build of the app: same Express routes/behavior as
// server.js, but backed by D1 (serverless SQLite) instead of a local
// better-sqlite3 file, and serving the frontend via the Workers "assets"
// binding instead of the filesystem. See wrangler.jsonc for the D1 + assets
// bindings, and migrations/0001_init.sql for the schema (applied via
// `wrangler d1 migrations apply`, not created at runtime like server.js did).
//
// server.js (the plain Node/Express version) is left untouched alongside
// this file, in case you'd rather deploy that on a regular VPS instead.

import { env } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import express from 'express';
// Dependency-free .xlsx writer, shared with server.js — see that file for why
// this isn't a library. Imported as a default (CommonJS) export so the same
// module works unchanged in both the Worker bundle and plain Node.
import xlsxExport from './xlsx-export.js';

const app = express();

// Hand-rolled JSON body parser, in place of express.json(). express.json()
// pulls in body-parser -> iconv-lite, and iconv-lite's charset-conversion
// code path doesn't run under the Workers nodejs_compat runtime (it throws
// "require_streams(...) is not a function" at cold start). We only ever
// need to parse UTF-8 JSON bodies here, so this sidesteps that entirely.
const MAX_BODY_BYTES = 8 * 1024 * 1024; // covers can be data: URLs
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH'].includes(req.method)) {
    req.body = {};
    return next();
  }
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      tooLarge = true;
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (tooLarge) {
      res.status(413).json({ error: 'Request body is too large.' });
      return;
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!raw) {
      req.body = {};
      return next();
    }
    try {
      req.body = JSON.parse(raw);
    } catch (err) {
      res.status(400).json({ error: 'Invalid JSON body.' });
      return;
    }
    next();
  });
  req.on('error', (err) => next(err));
});

// ---------- Tiny D1 helpers ----------
// D1's API is async, and only supports positional `?` placeholders (no
// @name binding like better-sqlite3 supported) — these three helpers stand
// in for better-sqlite3's .get()/.all()/.run(), same shape, just awaited.
async function dbGet(sql, ...params) {
  const row = await env.DB.prepare(sql).bind(...params).first();
  return row || undefined;
}
async function dbAll(sql, ...params) {
  const { results } = await env.DB.prepare(sql).bind(...params).all();
  return results;
}
async function dbRun(sql, ...params) {
  return env.DB.prepare(sql).bind(...params).run();
}

// ---------- Pages (clean URLs for the multi-page site) ----------
// The literal static files (style.css, common.js, the *.html files
// themselves, images, etc.) are served automatically by the Workers assets
// binding, without ever reaching this Worker. These routes exist only to map
// a clean URL (no ".html") onto the right asset file.
async function sendAsset(res, assetPath) {
  const assetRes = await env.ASSETS.fetch(`https://assets.local/${assetPath}`);
  res.status(assetRes.status);
  assetRes.headers.forEach((value, key) => {
    const k = key.toLowerCase();
    if (k === 'content-encoding' || k === 'content-length') return; // let res.send recompute these
    res.setHeader(key, value);
  });
  res.send(Buffer.from(await assetRes.arrayBuffer()));
}

app.get('/', (req, res) => res.redirect('/home'));
app.get('/home', (req, res) => sendAsset(res, 'home.html'));
app.get('/libraries', (req, res) => sendAsset(res, 'libraries.html'));
app.get('/library/:slug', (req, res) => sendAsset(res, 'library.html'));
app.get('/shelf/:id', (req, res) => sendAsset(res, 'shelf.html'));
app.get('/checkout', (req, res) => sendAsset(res, 'checkout.html'));
// "Add a Book" is no longer a standalone top-level page — see server.js's
// comment history for why. Old bookmarks land on the library gallery.
app.get('/add', (req, res) => res.redirect('/libraries'));
// Legacy routes from before "Libraries" was a single page with a library
// picker, kept as friendly redirects so old bookmarks/links still work.
app.get('/personal', (req, res) => res.redirect('/library/personal'));
app.get('/school', (req, res) => res.redirect('/library/school'));
app.get('/personal/shelf/:id', (req, res) => res.redirect(`/shelf/${req.params.id}?lib=personal`));
app.get('/school/shelf/:id', (req, res) => res.redirect(`/shelf/${req.params.id}?lib=school`));
app.get('/library', (req, res) => res.redirect('/libraries'));
app.get('/stats', (req, res) => res.redirect('/libraries'));

// ---------- Libraries (dynamic — not just "personal"/"school") ----------
const LIST_LIBRARIES_SQL = 'SELECT * FROM libraries ORDER BY sort_order ASC, name COLLATE NOCASE ASC';
const FIND_LIBRARY_BY_SLUG_SQL = 'SELECT * FROM libraries WHERE slug = ?';
const INSERT_LIBRARY_SQL = 'INSERT INTO libraries (slug, name, icon, sort_order) VALUES (?, ?, ?, ?)';
const MAX_LIBRARY_SORT_ORDER_SQL = 'SELECT MAX(sort_order) AS m FROM libraries';

function slugify(name) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

async function uniqueLibrarySlug(name) {
  const base = slugify(name) || 'library';
  let slug = base;
  let n = 2;
  while (await dbGet(FIND_LIBRARY_BY_SLUG_SQL, slug)) {
    slug = `${base}-${n}`;
    n += 1;
  }
  return slug;
}

// Resolve any incoming "library" query/body value to a real library slug —
// or the special 'all' value, which means "every library, unscoped". Falls
// back to the first library (by sort order) for anything unrecognized.
async function cleanLibrary(v) {
  if (v === 'all') return 'all';
  if (v && (await dbGet(FIND_LIBRARY_BY_SLUG_SQL, v))) return v;
  const libs = await dbAll(LIST_LIBRARIES_SQL);
  return libs.length ? libs[0].slug : 'personal';
}

async function listLibrariesWithCounts() {
  const counts = await dbAll('SELECT library, COUNT(*) AS n FROM books GROUP BY library');
  const countMap = new Map(counts.map((c) => [c.library, c.n]));
  const libs = await dbAll(LIST_LIBRARIES_SQL);
  return libs.map((lib) => ({ ...lib, book_count: countMap.get(lib.slug) || 0 }));
}

// Note: D1 only supports positional `?` placeholders, not @name binding —
// so unlike server.js's named-parameter insert, this one takes a plain
// ordered array of values (see the two call sites below).
const INSERT_BOOK_SQL = `
  INSERT INTO books (isbn, title, authors, publisher, published_date, page_count, height_cm, description, cover_url, source, genre, fiction_type, library, categories, lexile, grade_level)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;
const FIND_BY_ISBN_SQL = 'SELECT * FROM books WHERE isbn = ?';
const FIND_BY_ID_SQL = 'SELECT * FROM books WHERE id = ?';
const DELETE_BOOK_SQL = 'DELETE FROM books WHERE id = ?';
const CHECKOUT_SQL = `
  UPDATE books
  SET status = 'checked_out', borrower = ?, checked_out_at = datetime('now'),
      due_at = ?, due_time = ?, checkout_kind = ?
  WHERE id = ? AND status = 'available'
`;
const CHECKIN_SQL = `
  UPDATE books
  SET status = 'available', borrower = NULL, checked_out_at = NULL, due_at = NULL,
      due_time = NULL, checkout_kind = NULL, class_hour = NULL
  WHERE id = ? AND status = 'checked_out'
`;
const SET_READING_STATUS_SQL = 'UPDATE books SET reading_status = ?, reading_started_at = ? WHERE id = ?';
const SET_READING_STARTED_SQL = 'UPDATE books SET reading_started_at = ? WHERE id = ?';
const SET_RATING_SQL = 'UPDATE books SET rating = ? WHERE id = ?';
const SET_NOTES_SQL = 'UPDATE books SET notes = ? WHERE id = ?';
const SET_GENRE_SQL = 'UPDATE books SET genre = ?, fiction_type = ? WHERE id = ?';
const SET_COVER_SQL = 'UPDATE books SET cover_url = ? WHERE id = ?';
const SET_IS_READ_SQL = 'UPDATE books SET is_read = ? WHERE id = ?';
const INSERT_SESSION_SQL = `
  INSERT INTO reading_sessions (book_id, started_at, finished_at, duration_days)
  VALUES (?, ?, ?, ?)
`;
const SESSIONS_FOR_BOOK_SQL = 'SELECT * FROM reading_sessions WHERE book_id = ? ORDER BY finished_at DESC';
const FIND_SESSION_SQL = 'SELECT * FROM reading_sessions WHERE id = ? AND book_id = ?';
const UPDATE_SESSION_SQL = 'UPDATE reading_sessions SET started_at = ?, finished_at = ?, duration_days = ? WHERE id = ?';
const DELETE_SESSION_SQL = 'DELETE FROM reading_sessions WHERE id = ?';

// Checkout / borrower history
const INSERT_CHECKOUT_HISTORY_SQL = `
  INSERT INTO checkout_history (book_id, borrower, checked_out_at, returned_at, notes, rating, checkout_kind, due_time, due_at, class_hour)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;
const OPEN_CHECKOUT_HISTORY_FOR_BOOK_SQL = `
  SELECT * FROM checkout_history WHERE book_id = ? AND returned_at IS NULL ORDER BY checked_out_at DESC LIMIT 1
`;
const RETURN_CHECKOUT_HISTORY_SQL = 'UPDATE checkout_history SET returned_at = ? WHERE id = ?';
const CHECKOUT_HISTORY_FOR_BOOK_SQL = 'SELECT * FROM checkout_history WHERE book_id = ? ORDER BY checked_out_at DESC';
const FIND_CHECKOUT_HISTORY_SQL = 'SELECT * FROM checkout_history WHERE id = ? AND book_id = ?';
const UPDATE_CHECKOUT_HISTORY_SQL = `
  UPDATE checkout_history SET borrower = ?, checked_out_at = ?, returned_at = ?, notes = ?, rating = ? WHERE id = ?
`;
const DELETE_CHECKOUT_HISTORY_SQL = 'DELETE FROM checkout_history WHERE id = ?';

// Shelves
const LIST_SHELVES_SQL = `
  SELECT s.*, COUNT(bs.book_id) AS book_count
  FROM shelves s
  LEFT JOIN book_shelves bs ON bs.shelf_id = s.id
  WHERE s.library = ?
  GROUP BY s.id
  ORDER BY s.name COLLATE NOCASE
`;
const INSERT_SHELF_SQL = 'INSERT INTO shelves (name, library) VALUES (?, ?)';
const FIND_SHELF_BY_NAME_SQL = 'SELECT * FROM shelves WHERE name = ? COLLATE NOCASE AND library = ?';
const FIND_SHELF_BY_ID_SQL = 'SELECT * FROM shelves WHERE id = ?';
const DELETE_SHELF_SQL = 'DELETE FROM shelves WHERE id = ?';
const ADD_BOOK_TO_SHELF_SQL = 'INSERT OR IGNORE INTO book_shelves (book_id, shelf_id) VALUES (?, ?)';
const REMOVE_BOOK_FROM_SHELF_SQL = 'DELETE FROM book_shelves WHERE book_id = ? AND shelf_id = ?';
const SHELVES_FOR_BOOK_SQL = `
  SELECT s.id, s.name FROM shelves s
  JOIN book_shelves bs ON bs.shelf_id = s.id
  WHERE bs.book_id = ?
  ORDER BY s.name COLLATE NOCASE
`;

// Tags
const LIST_TAGS_SQL = `
  SELECT t.*, COUNT(bt.book_id) AS book_count
  FROM tags t
  LEFT JOIN book_tags bt ON bt.tag_id = t.id
  WHERE t.library = ?
  GROUP BY t.id
  ORDER BY t.name COLLATE NOCASE
`;
const INSERT_TAG_SQL = 'INSERT INTO tags (name, library) VALUES (?, ?)';
const FIND_TAG_BY_NAME_SQL = 'SELECT * FROM tags WHERE name = ? COLLATE NOCASE AND library = ?';
const ADD_BOOK_TAG_SQL = 'INSERT OR IGNORE INTO book_tags (book_id, tag_id) VALUES (?, ?)';
const REMOVE_BOOK_TAG_SQL = 'DELETE FROM book_tags WHERE book_id = ? AND tag_id = ?';
const TAGS_FOR_BOOK_SQL = `
  SELECT t.id, t.name FROM tags t
  JOIN book_tags bt ON bt.tag_id = t.id
  WHERE bt.book_id = ?
  ORDER BY t.name COLLATE NOCASE
`;

// List of distinct genres in use (per library, or every library at once), for
// the filter dropdown.
const LIST_GENRES_SQL = `
  SELECT genre, COUNT(*) AS book_count
  FROM books
  WHERE genre IS NOT NULL AND genre != '' AND library = ?
  GROUP BY genre COLLATE NOCASE
  ORDER BY genre COLLATE NOCASE
`;
const LIST_GENRES_ALL_LIBRARIES_SQL = `
  SELECT genre, COUNT(*) AS book_count
  FROM books
  WHERE genre IS NOT NULL AND genre != ''
  GROUP BY genre COLLATE NOCASE
  ORDER BY genre COLLATE NOCASE
`;

// Attach tags + shelves + reading history + borrower history to a raw book row.
async function hydrateBook(book) {
  if (!book) return book;
  const history = await dbAll(CHECKOUT_HISTORY_FOR_BOOK_SQL, book.id);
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
    tags: await dbAll(TAGS_FOR_BOOK_SQL, book.id),
    shelves: await dbAll(SHELVES_FOR_BOOK_SQL, book.id),
    sessions: await dbAll(SESSIONS_FOR_BOOK_SQL, book.id),
    checkoutHistory: history,
    borrowerCount: new Set(history.map((h) => h.borrower.toLowerCase())).size,
  };
}

async function getBookOrNull(id) {
  const book = await dbGet(FIND_BY_ID_SQL, id);
  return book ? hydrateBook(book) : null;
}

async function findOrCreateTag(name, library) {
  const clean = name.trim();
  if (!clean) return null;
  const existing = await dbGet(FIND_TAG_BY_NAME_SQL, clean, library);
  if (existing) return existing;
  const info = await dbRun(INSERT_TAG_SQL, clean, library);
  return { id: info.meta.last_row_id, name: clean, library };
}

// Build the (possibly filtered) list of books: text search, reading status,
// shelf membership, tag, and/or genre — all combinable, scoped to a library
// unless library is 'all' (every library at once).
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

async function listBooks({ q, status, shelfId, tag, genre, library, gradeLevel, lexileMin, lexileMax, sort } = {}) {
  const lib = await cleanLibrary(library);
  const joins = [];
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

  let rows = await dbAll(sql, ...joinParams, ...whereParams);
  rows = filterByLexile(rows, lexileMin, lexileMax);
  return Promise.all(rows.map(hydrateBook));
}

// ---------- Helpers ----------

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
// category/subject metadata a lookup API returns.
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
// though the underlying image is also served over https — on an https page
// (like this one, once deployed) that's mixed content, which browsers block.
// books.google.com and covers.openlibrary.org both serve https fine, so it's
// safe to just force the scheme.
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

// Look up book metadata by ISBN, trying Google Books first, then falling
// back to the Open Library API.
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

// Adding a book that's already in the library means the user owns another
// copy, not that they made a mistake — so the existing row gains a copy
// rather than the add being rejected. Returns the updated book.
async function addCopyToExisting(bookId) {
  await dbRun('UPDATE books SET copies = COALESCE(copies, 1) + 1 WHERE id = ?', bookId);
  return getBookOrNull(bookId);
}

// Optionally file a newly added book onto a bookshelf. Adding to a shelf is
// opt-in — with no shelf_id the book simply lands in the library unshelved,
// which is the default the Add a Book form ships with. The shelf must belong
// to the same library the book went into.
async function assignShelfOnAdd(bookId, shelfId, library) {
  if (!bookId || !shelfId) return;
  const shelf = await dbGet('SELECT * FROM shelves WHERE id = ?', shelfId);
  if (!shelf || shelf.library !== library) return;
  await dbRun(ADD_BOOK_TO_SHELF_SQL, bookId, shelfId);
}

// ---------- API routes ----------

app.post('/api/scan', async (req, res) => {
  const isbn = normalizeIsbn(req.body.isbn);
  const library = await cleanLibrary(req.body.library);

  if (!isValidIsbn(isbn)) {
    return res.status(400).json({ error: `"${req.body.isbn}" doesn't look like a valid ISBN.` });
  }

  const existing = await dbGet(FIND_BY_ISBN_SQL, isbn);
  if (existing) {
    const book = await addCopyToExisting(existing.id);
    await assignShelfOnAdd(existing.id, req.body.shelf_id, library);
    return res.status(200).json({ book, duplicate: true, copyAdded: true });
  }

  const meta = await lookupBook(isbn);
  if (!meta) {
    return res.status(404).json({
      error: `No book found for ISBN ${isbn}. You can add it manually instead.`,
      isbn,
    });
  }

  await dbRun(
    INSERT_BOOK_SQL,
    isbn,
    meta.title,
    meta.authors,
    meta.publisher,
    meta.published_date,
    meta.page_count,
    meta.height_cm || null,
    meta.description,
    meta.cover_url,
    meta.source,
    meta.genre || null,
    meta.fiction_type || 'Unknown',
    library,
    meta.categories || null,
    // Anything the user typed into the reading-level fields wins over the
    // grade band we guessed from the categories.
    (req.body.lexile || '').trim() || null,
    (req.body.grade_level || '').trim() || meta.grade_level || null
  );
  const savedRow = await dbGet(FIND_BY_ISBN_SQL, isbn);
  await assignShelfOnAdd(savedRow && savedRow.id, req.body.shelf_id, library);
  const saved = await getBookOrNull(savedRow.id);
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

  const existing = await dbGet(FIND_BY_ISBN_SQL, isbn);
  if (existing) {
    return res.status(200).json({ isbn, duplicate: true, book: await getBookOrNull(existing.id) });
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
app.post('/api/scan/batch', async (req, res) => {
  const library = await cleanLibrary(req.body.library);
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

    const existing = await dbGet(FIND_BY_ISBN_SQL, isbn);
    if (existing) {
      await addCopyToExisting(existing.id);
      await assignShelfOnAdd(existing.id, req.body.shelf_id, library);
      results.push({ isbn, status: 'copy-added', title: existing.title });
      continue;
    }

    try {
      await dbRun(
        INSERT_BOOK_SQL,
        isbn,
        entry.title || 'Untitled',
        entry.authors || '',
        entry.publisher || '',
        entry.published_date || '',
        entry.page_count || null,
        entry.height_cm || null,
        entry.description || '',
        entry.cover_url || '',
        entry.source || 'batch-scan',
        entry.genre || null,
        entry.fiction_type || 'Unknown',
        library,
        entry.categories || null,
        (entry.lexile || '').trim() || null,
        (entry.grade_level || '').trim() || null
      );
      const savedRow = await dbGet(FIND_BY_ISBN_SQL, isbn);
      await assignShelfOnAdd(savedRow && savedRow.id, req.body.shelf_id, library);
      results.push({
        isbn,
        status: 'added',
        title: entry.title || 'Untitled',
        book: savedRow ? await getBookOrNull(savedRow.id) : null,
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

app.post('/api/books', async (req, res) => {
  const isbn = normalizeIsbn(req.body.isbn) || `manual-${Date.now()}`;
  const library = await cleanLibrary(req.body.library);
  const existing = await dbGet(FIND_BY_ISBN_SQL, isbn);
  if (existing) {
    const book = await addCopyToExisting(existing.id);
    await assignShelfOnAdd(existing.id, req.body.shelf_id, library);
    return res.status(200).json({ book, duplicate: true, copyAdded: true });
  }
  await dbRun(
    INSERT_BOOK_SQL,
    isbn,
    req.body.title || 'Untitled',
    req.body.authors || '',
    req.body.publisher || '',
    req.body.published_date || '',
    req.body.page_count || null,
    Number(req.body.height_cm) || null,
    req.body.description || '',
    req.body.cover_url || '',
    'manual',
    req.body.genre || null,
    req.body.fiction_type || 'Unknown',
    library,
    req.body.categories || null,
    (req.body.lexile || '').trim() || null,
    (req.body.grade_level || '').trim() || null
  );
  const savedRow = await dbGet(FIND_BY_ISBN_SQL, isbn);
  await assignShelfOnAdd(savedRow && savedRow.id, req.body.shelf_id, library);
  const saved = await getBookOrNull(savedRow.id);
  res.status(201).json({ book: saved, duplicate: false });
});

// Export a library (or every library at once) as a real .xlsx workbook. The
// spreadsheet is built in-process — see xlsx-export.js — so this adds no
// dependency to the Worker bundle.
app.get('/api/export.xlsx', async (req, res) => {
  const { buildXlsx, EXPORT_HEADERS, exportRow } = xlsxExport;
  const library = await cleanLibrary(req.query.library);

  const libs = await dbAll(LIST_LIBRARIES_SQL);
  const nameBySlug = new Map(libs.map((l) => [l.slug, l.name]));
  const libraryNameFor = (slug) => nameBySlug.get(slug) || slug || '';

  const books = await listBooks({ library });
  const label = library === 'all' ? 'All libraries' : libraryNameFor(library);

  const bytes = buildXlsx({
    sheetName: label,
    headers: EXPORT_HEADERS,
    rows: books.map((b) => exportRow(b, libraryNameFor)),
  });

  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = `my-shelves-${(library === 'all' ? 'all-libraries' : library)}-${stamp}.xlsx`;

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(Buffer.from(bytes));
});

// Edit a book's reading level. Both fields are free text: Lexile measures
// carry prefixes ("AD740L") and a grade level may be a band ("4-6"), so
// neither is coerced to a number — they're stored as typed, trimmed.
app.post('/api/books/:id/reading-level', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });

  const lexile = (req.body.lexile || '').trim().slice(0, 40) || null;
  const gradeLevel = (req.body.grade_level || '').trim().slice(0, 40) || null;

  await dbRun('UPDATE books SET lexile = ?, grade_level = ? WHERE id = ?', lexile, gradeLevel, req.params.id);
  res.json({ book: await getBookOrNull(req.params.id) });
});

// Edit a book's synopsis — used when no lookup source had one and the user
// wants to write their own.
app.post('/api/books/:id/synopsis', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });
  const description = String(req.body.description || '').trim().slice(0, 8000);
  await dbRun('UPDATE books SET description = ? WHERE id = ?', description || null, req.params.id);
  res.json({ book: await getBookOrNull(req.params.id) });
});

app.get('/api/books', async (req, res) => {
  const q = (req.query.q || '').trim();
  const status = (req.query.status || '').trim();
  const shelfId = req.query.shelf ? Number(req.query.shelf) : null;
  const tag = (req.query.tag || '').trim();
  const genre = (req.query.genre || '').trim();
  const library = await cleanLibrary(req.query.library);
  const gradeLevel = (req.query.grade || '').trim();
  const lexileMin = (req.query.lexile_min || '').trim();
  const lexileMax = (req.query.lexile_max || '').trim();
  const sort = (req.query.sort || '').trim();

  res.json(await listBooks({ q, status, shelfId, tag, genre, library, gradeLevel, lexileMin, lexileMax, sort }));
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

async function classHoursFor(library) {
  const rows = await dbAll('SELECT hour, ends_at FROM class_hours WHERE library = ? ORDER BY hour', library);
  const byHour = new Map((rows || []).map((r) => [Number(r.hour), r.ends_at]));
  return defaultClassHours().map((d) => ({
    hour: d.hour,
    ends_at: byHour.get(d.hour) || d.ends_at,
    configured: byHour.has(d.hour),
  }));
}

app.get('/api/class-hours', async (req, res) => {
  const library = await cleanLibrary(req.query.library);
  // `defaults` travels with the answer so the settings panel's "restore
  // defaults" button has no second copy of the schedule to fall out of step.
  res.json({ library, hours: await classHoursFor(library), defaults: defaultClassHours() });
});

app.put('/api/class-hours', async (req, res) => {
  const library = await cleanLibrary(req.body.library);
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
  for (const row of clean) {
    await dbRun(
      `INSERT INTO class_hours (library, hour, ends_at) VALUES (?, ?, ?)
       ON CONFLICT(library, hour) DO UPDATE SET ends_at = excluded.ends_at`,
      library, row.hour, row.ends_at
    );
  }
  res.json({ library, hours: await classHoursFor(library), defaults: defaultClassHours() });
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
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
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
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'public, max-age=604800');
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

app.post('/api/books/:id/cover-color', async (req, res) => {
  const color = normalizeHexColor(req.body && req.body.color);
  if (!color) return res.status(400).json({ error: 'Not a colour.' });
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });
  await dbRun('UPDATE books SET cover_color = ? WHERE id = ?', color, book.id);
  res.json({ ok: true, color });
});

// Deleting with ?scope=copy removes ONE copy of a title you own several of;
// anything else removes the title and all its copies. A title down to its last
// copy is removed outright either way.
app.delete('/api/books/:id', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });

  const copies = Math.max(1, Number(book.copies) || 1);
  if (req.query.scope === 'copy' && copies > 1) {
    await dbRun('UPDATE books SET copies = copies - 1 WHERE id = ?', req.params.id);
    return res.json({ book: await getBookOrNull(req.params.id), removedCopy: true });
  }

  await dbRun(DELETE_BOOK_SQL, req.params.id);
  res.status(204).end();
});

app.post('/api/books/:id/checkout', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });

  // With multiple copies, "already checked out" only holds once EVERY copy is
  // out. The refusal names who has them and when each is due, so the user can
  // see why there's nothing left to lend.
  const hydrated = await getBookOrNull(req.params.id);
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
      const schedule = await classHoursFor(await cleanLibrary(book.library));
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

  await dbRun(CHECKOUT_SQL, borrower, dueAt, dueTime, kind, req.params.id);
  await dbRun('UPDATE books SET class_hour = ? WHERE id = ?', classHour, req.params.id);
  await dbRun(
    INSERT_CHECKOUT_HISTORY_SQL,
    req.params.id,
    borrower,
    new Date().toISOString(),
    null,
    null,
    null,
    kind,
    dueTime,
    dueAt,
    classHour
  );
  res.json({ book: await getBookOrNull(req.params.id) });
});

app.post('/api/books/:id/checkin', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });

  const hydrated = await getBookOrNull(req.params.id);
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

  await dbRun(RETURN_CHECKOUT_HISTORY_SQL, new Date().toISOString(), loan.id);

  // The book-level borrower/due fields summarise the most recent remaining
  // loan; with none left the book is fully back on the shelf.
  const after = await getBookOrNull(req.params.id);
  if (!after.currentLoans.length) {
    await dbRun(CHECKIN_SQL, req.params.id);
  }

  res.json({ book: await getBookOrNull(req.params.id), returned: loan });
});

// ---------- Borrower / checkout history ----------

app.post('/api/books/:id/checkout-history', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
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

  // A manually logged past borrow is always a long-term one.
  await dbRun(
    INSERT_CHECKOUT_HISTORY_SQL,
    req.params.id,
    borrower,
    checkedOutAt,
    returnedAt,
    notes,
    rating,
    'standard',
    null,
    null,
    null
  );
  res.status(201).json({ book: await getBookOrNull(req.params.id) });
});

app.post('/api/books/:id/checkout-history/:historyId', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  const entry = await dbGet(FIND_CHECKOUT_HISTORY_SQL, req.params.historyId, req.params.id);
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

  await dbRun(UPDATE_CHECKOUT_HISTORY_SQL, borrower, checkedOutAt, returnedAt, notes, rating, req.params.historyId);
  res.json({ book: await getBookOrNull(req.params.id) });
});

app.delete('/api/books/:id/checkout-history/:historyId', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  const entry = await dbGet(FIND_CHECKOUT_HISTORY_SQL, req.params.historyId, req.params.id);
  if (!entry) return res.status(404).json({ error: 'Checkout entry not found' });

  await dbRun(DELETE_CHECKOUT_HISTORY_SQL, req.params.historyId);
  res.json({ book: await getBookOrNull(req.params.id) });
});

app.post('/api/books/:id/status', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });

  const status = req.body.status;
  if (!['unread', 'reading', 'read'].includes(status)) {
    return res.status(400).json({ error: 'status must be unread, reading, or read.' });
  }

  if (status === book.reading_status) {
    return res.json({ book: await getBookOrNull(req.params.id) });
  }

  if (status === 'reading') {
    await dbRun(SET_READING_STATUS_SQL, 'reading', todayStr(), req.params.id);
  } else if (status === 'read') {
    if (book.reading_status === 'reading' && book.reading_started_at) {
      const finishedAt = todayStr();
      const duration = daysBetween(book.reading_started_at, finishedAt);
      await dbRun(INSERT_SESSION_SQL, req.params.id, book.reading_started_at, finishedAt, duration);
    }
    await dbRun(SET_READING_STATUS_SQL, 'read', null, req.params.id);
  } else {
    await dbRun(SET_READING_STATUS_SQL, 'unread', null, req.params.id);
  }

  await dbRun(SET_IS_READ_SQL, status === 'read' ? 1 : 0, req.params.id);

  res.json({ book: await getBookOrNull(req.params.id) });
});

app.post('/api/books/:id/reading-started', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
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
  await dbRun(SET_READING_STARTED_SQL, startedAt, req.params.id);
  res.json({ book: await getBookOrNull(req.params.id) });
});

app.post('/api/books/:id/sessions/:sessionId', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  const session = await dbGet(FIND_SESSION_SQL, req.params.sessionId, req.params.id);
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
  await dbRun(UPDATE_SESSION_SQL, startedAt, finishedAt, duration, req.params.sessionId);
  res.json({ book: await getBookOrNull(req.params.id) });
});

app.post('/api/books/:id/sessions', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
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
  await dbRun(INSERT_SESSION_SQL, req.params.id, startedAt, finishedAt, duration);
  res.json({ book: await getBookOrNull(req.params.id) });
});

app.delete('/api/books/:id/sessions/:sessionId', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  const session = await dbGet(FIND_SESSION_SQL, req.params.sessionId, req.params.id);
  if (!session) return res.status(404).json({ error: 'Reading session not found' });

  await dbRun(DELETE_SESSION_SQL, req.params.sessionId);
  res.json({ book: await getBookOrNull(req.params.id) });
});

app.post('/api/books/:id/rating', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });
  const rating = req.body.rating === null || req.body.rating === undefined ? null : Number(req.body.rating);
  if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
    return res.status(400).json({ error: 'rating must be an integer from 1 to 5 (or null).' });
  }
  await dbRun(SET_RATING_SQL, rating, req.params.id);
  res.json({ book: await getBookOrNull(req.params.id) });
});

app.post('/api/books/:id/notes', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });
  await dbRun(SET_NOTES_SQL, (req.body.notes || '').toString(), req.params.id);
  res.json({ book: await getBookOrNull(req.params.id) });
});

app.post('/api/books/:id/genre', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });
  const genre = (req.body.genre || '').trim() || null;
  const fictionType = ['Fiction', 'Nonfiction', 'Unknown'].includes(req.body.fiction_type)
    ? req.body.fiction_type
    : 'Unknown';
  await dbRun(SET_GENRE_SQL, genre, fictionType, req.params.id);
  res.json({ book: await getBookOrNull(req.params.id) });
});

app.post('/api/books/:id/cover', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Not found' });
  const coverUrl = (req.body.cover_url || '').toString().trim();
  if (coverUrl.length > 6_000_000) {
    return res.status(413).json({ error: 'That image is too large — try a smaller one.' });
  }
  await dbRun(SET_COVER_SQL, coverUrl || null, req.params.id);
  res.json({ book: await getBookOrNull(req.params.id) });
});

// ---------- Shelves ----------

app.get('/api/shelves', async (req, res) => {
  res.json(await dbAll(LIST_SHELVES_SQL, await cleanLibrary(req.query.library)));
});

app.post('/api/shelves', async (req, res) => {
  const name = (req.body.name || '').trim();
  const library = await cleanLibrary(req.body.library);
  if (!name) return res.status(400).json({ error: 'A shelf name is required.' });

  const existing = await dbGet(FIND_SHELF_BY_NAME_SQL, name, library);
  if (existing) return res.status(200).json({ shelf: existing, duplicate: true });

  const info = await dbRun(INSERT_SHELF_SQL, name, library);
  res.status(201).json({ shelf: await dbGet(FIND_SHELF_BY_ID_SQL, info.meta.last_row_id), duplicate: false });
});

app.delete('/api/shelves/:id', async (req, res) => {
  const info = await dbRun(DELETE_SHELF_SQL, req.params.id);
  if (info.meta.changes === 0) return res.status(404).json({ error: 'Not found' });
  res.status(204).end();
});

app.post('/api/books/:id/shelves', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  const shelfId = Number(req.body.shelf_id);
  const shelf = await dbGet(FIND_SHELF_BY_ID_SQL, shelfId);
  if (!shelf) return res.status(404).json({ error: 'Shelf not found' });

  await dbRun(ADD_BOOK_TO_SHELF_SQL, req.params.id, shelfId);
  res.json({ book: await getBookOrNull(req.params.id) });
});

app.delete('/api/books/:id/shelves/:shelfId', async (req, res) => {
  if (!(await dbGet(FIND_BY_ID_SQL, req.params.id))) return res.status(404).json({ error: 'Book not found' });
  await dbRun(REMOVE_BOOK_FROM_SHELF_SQL, req.params.id, req.params.shelfId);
  res.json({ book: await getBookOrNull(req.params.id) });
});

// ---------- Tags ----------

app.get('/api/tags', async (req, res) => {
  res.json(await dbAll(LIST_TAGS_SQL, await cleanLibrary(req.query.library)));
});

app.post('/api/books/:id/tags', async (req, res) => {
  const book = await dbGet(FIND_BY_ID_SQL, req.params.id);
  if (!book) return res.status(404).json({ error: 'Book not found' });
  const tag = await findOrCreateTag(req.body.tag || '', book.library);
  if (!tag) return res.status(400).json({ error: 'A tag name is required.' });

  await dbRun(ADD_BOOK_TAG_SQL, req.params.id, tag.id);
  res.json({ book: await getBookOrNull(req.params.id) });
});

app.delete('/api/books/:id/tags/:tagId', async (req, res) => {
  if (!(await dbGet(FIND_BY_ID_SQL, req.params.id))) return res.status(404).json({ error: 'Book not found' });
  await dbRun(REMOVE_BOOK_TAG_SQL, req.params.id, req.params.tagId);
  res.json({ book: await getBookOrNull(req.params.id) });
});

// ---------- Genres ----------

app.get('/api/genres', async (req, res) => {
  const lib = await cleanLibrary(req.query.library);
  res.json(lib === 'all' ? await dbAll(LIST_GENRES_ALL_LIBRARIES_SQL) : await dbAll(LIST_GENRES_SQL, lib));
});

// ---------- Libraries ----------

// How many spines a little bookcase draws before it stops.
const MINI_SPINE_LIMIT = 16;

app.get('/api/libraries', async (req, res) => {
  const libs = await listLibrariesWithCounts();
  // Each library is drawn as a little bookcase in the gallery, so send a
  // handful of its books along — just enough to raise spines from. One
  // query for the lot rather than one per library: the gallery is the
  // first thing the app asks for, and it must not get slower or more
  // fragile as libraries are added.
  try {
    const spines = await dbAll(
      'SELECT id, isbn, title, page_count, height_cm, cover_color, library FROM books ORDER BY added_at DESC'
    );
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

app.post('/api/libraries', async (req, res) => {
  const name = (req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'A library name is required.' });
  if (name.length > 60) return res.status(400).json({ error: 'That name is too long.' });

  const icon = (req.body.icon || '').trim().slice(0, 4) || '📚';
  const slug = await uniqueLibrarySlug(name);
  const maxSort = await dbGet(MAX_LIBRARY_SORT_ORDER_SQL);
  const sortOrder = (maxSort.m || 0) + 1;

  await dbRun(INSERT_LIBRARY_SQL, slug, name, icon, sortOrder);
  res.status(201).json({ library: await dbGet(FIND_LIBRARY_BY_SLUG_SQL, slug) });
});

app.get('/api/books/by-isbn/:isbn', async (req, res) => {
  const isbn = normalizeIsbn(req.params.isbn);
  const library = await cleanLibrary(req.query.library);
  const book = await dbGet(FIND_BY_ISBN_SQL, isbn);
  if (!book || (library !== 'all' && book.library !== library)) {
    return res.status(404).json({ error: `No book with ISBN ${isbn} in this library.`, isbn });
  }
  res.json({ book: await getBookOrNull(book.id) });
});

// ---------- Home dashboard ----------

app.get('/api/home-summary', async (req, res) => {
  const readingLib = req.query.readingLib ? await cleanLibrary(req.query.readingLib) : 'all';
  const addedLib = req.query.addedLib ? await cleanLibrary(req.query.addedLib) : 'all';

  const totalBooks = (await dbGet('SELECT COUNT(*) AS n FROM books')).n;
  const currentlyReading = (await dbGet(`SELECT COUNT(*) AS n FROM books WHERE reading_status = 'reading'`)).n;
  const checkedOut = (await dbGet(`SELECT COUNT(*) AS n FROM books WHERE status = 'checked_out'`)).n;
  const totalLibraries = (await dbGet('SELECT COUNT(*) AS n FROM libraries')).n;

  const recentlyAddedRows =
    addedLib === 'all'
      ? await dbAll('SELECT * FROM books ORDER BY added_at DESC LIMIT 8')
      : await dbAll('SELECT * FROM books WHERE library = ? ORDER BY added_at DESC LIMIT 8', addedLib);
  const recentlyAdded = await Promise.all(recentlyAddedRows.map(hydrateBook));

  const currentlyReadingRows =
    readingLib === 'all'
      ? await dbAll(`SELECT * FROM books WHERE reading_status = 'reading' ORDER BY reading_started_at DESC LIMIT 8`)
      : await dbAll(
          `SELECT * FROM books WHERE reading_status = 'reading' AND library = ? ORDER BY reading_started_at DESC LIMIT 8`,
          readingLib
        );
  const currentlyReadingBooks = await Promise.all(currentlyReadingRows.map(hydrateBook));

  // ---- What the new Home page needs on top of the tiles ----
  // Each library is drawn as a little bookcase, so it needs enough of its
  // books to draw spines from, plus its own counts. And the "coming back
  // today" strip needs every open loan that is due today or already late.
  const MINI_SPINES = 16;
  const libraryRows = await dbAll('SELECT slug, name, icon FROM libraries ORDER BY sort_order, name');
  const libraries = [];
  for (const lib of libraryRows) {
    const counts = await dbGet(
      `SELECT COUNT(*) AS titles, COALESCE(SUM(COALESCE(copies, 1)), 0) AS copies
         FROM books WHERE library = ?`,
      lib.slug
    );
    const shelves = (await dbGet('SELECT COUNT(*) AS n FROM shelves WHERE library = ?', lib.slug)).n;
    const out = (
      await dbGet(
        `SELECT COUNT(*) AS n FROM checkout_history h
           JOIN books b ON b.id = h.book_id
          WHERE h.returned_at IS NULL AND b.library = ?`,
        lib.slug
      )
    ).n;
    const overdue = (
      await dbGet(
        `SELECT COUNT(*) AS n FROM checkout_history h
           JOIN books b ON b.id = h.book_id
          WHERE h.returned_at IS NULL AND b.library = ?
            AND h.due_at IS NOT NULL AND date(h.due_at) < date('now')`,
        lib.slug
      )
    ).n;
    const spines = await dbAll(
      'SELECT id, isbn, title, page_count, height_cm, cover_color FROM books WHERE library = ? ORDER BY added_at DESC LIMIT ?',
      lib.slug,
      MINI_SPINES
    );
    libraries.push({
        slug: lib.slug,
        name: lib.name,
        icon: lib.icon,
        titles: counts.titles,
        copies: counts.copies,
        shelves,
        out,
        overdue,
      spines,
    });
  }

  const openLoans = await dbAll(
    `SELECT h.id AS loan_id, h.borrower, h.checked_out_at, h.due_at, h.due_time, h.checkout_kind,
            b.id AS book_id, b.title, b.authors, b.cover_url, b.library
       FROM checkout_history h
       JOIN books b ON b.id = h.book_id
      WHERE h.returned_at IS NULL
      ORDER BY (h.due_at IS NULL), h.due_at`
  );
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
    copies: (await dbGet('SELECT COALESCE(SUM(COALESCE(copies, 1)), 0) AS n FROM books')).n,
    out: (await dbGet('SELECT COUNT(*) AS n FROM checkout_history WHERE returned_at IS NULL')).n,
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

const PACE_FAST_MIN = 40;
const PACE_MODERATE_MIN = 15;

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

async function completedSessions({ from, to, library } = {}) {
  const lib = await cleanLibrary(library);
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
  const sessions = await dbAll(sql, ...params);

  const results = [];
  for (const s of sessions) {
    const tagRows = await dbAll('SELECT t.name FROM tags t JOIN book_tags bt ON bt.tag_id = t.id WHERE bt.book_id = ?', s.book_id);
    results.push({ ...s, tags: tagRows.map((t) => t.name) });
  }
  return results;
}

async function buildStats({ from, to, library } = {}) {
  const sessions = await completedSessions({ from, to, library });

  const totals = {
    booksRead: sessions.length,
    pagesRead: sessions.reduce((sum, s) => sum + (s.page_count || 0), 0),
  };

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

  const pace = { slow: 0, moderate: 0, fast: 0, unknown: 0 };
  for (const s of sessions) pace[paceBucket(s.page_count, s.duration_days)] += 1;

  const pageLength = { under300: 0, '300to499': 0, '500plus': 0, unknown: 0 };
  for (const s of sessions) pageLength[pageLengthBucket(s.page_count)] += 1;

  const fictionType = { Fiction: 0, Nonfiction: 0, Unknown: 0 };
  for (const s of sessions) {
    const key = ['Fiction', 'Nonfiction'].includes(s.fiction_type) ? s.fiction_type : 'Unknown';
    fictionType[key] += 1;
  }

  const genreMap = new Map();
  for (const s of sessions) {
    const g = s.genre || 'Unclassified';
    genreMap.set(g, (genreMap.get(g) || 0) + 1);
  }
  const byGenre = [...genreMap.entries()]
    .map(([genre, count]) => ({ genre, count }))
    .sort((a, b) => b.count - a.count);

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

  const monthMap = new Map();
  for (const s of sessions) {
    const month = s.finished_at.slice(0, 7);
    const cur = monthMap.get(month) || { month, books: 0, pages: 0 };
    cur.books += 1;
    cur.pages += s.page_count || 0;
    monthMap.set(month, cur);
  }
  const overTime = [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month));

  const lib = await cleanLibrary(library);
  const ratedBooks =
    lib === 'all'
      ? await dbAll(`SELECT rating FROM books WHERE reading_status = 'read' AND rating IS NOT NULL`)
      : await dbAll(`SELECT rating FROM books WHERE reading_status = 'read' AND rating IS NOT NULL AND library = ?`, lib);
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

app.get('/api/stats', async (req, res) => {
  const from = (req.query.from || '').trim() || null;
  const to = (req.query.to || '').trim() || null;
  res.json(await buildStats({ from, to, library: req.query.library }));
});

app.get('/api/stats/years', async (req, res) => {
  const lib = await cleanLibrary(req.query.library);
  const rows =
    lib === 'all'
      ? await dbAll(`SELECT DISTINCT substr(rs.finished_at, 1, 4) AS year FROM reading_sessions rs ORDER BY year DESC`)
      : await dbAll(
          `SELECT DISTINCT substr(rs.finished_at, 1, 4) AS year FROM reading_sessions rs JOIN books b ON b.id = rs.book_id WHERE b.library = ? ORDER BY year DESC`,
          lib
        );
  res.json(rows.map((r) => Number(r.year)));
});

app.get('/api/stats/wrapped', async (req, res) => {
  const year = (req.query.year || '').trim();
  const library = await cleanLibrary(req.query.library);
  if (!year || !/^\d{4}$/.test(year)) {
    return res.status(400).json({ error: 'A 4-digit year is required.' });
  }

  const yearStats = await buildStats({ from: `${year}-01-01`, to: `${year}-12-31`, library });

  const topGenre = yearStats.byGenre[0] || null;
  const topAuthor = yearStats.topAuthors[0] || null;

  const yearSessions = await completedSessions({ from: `${year}-01-01`, to: `${year}-12-31`, library });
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
      ? await dbAll(
          `SELECT substr(rs.finished_at, 1, 4) AS year, COUNT(*) AS books, SUM(COALESCE(b.page_count, 0)) AS pages
           FROM reading_sessions rs JOIN books b ON b.id = rs.book_id GROUP BY year ORDER BY year ASC`
        )
      : await dbAll(
          `SELECT substr(rs.finished_at, 1, 4) AS year, COUNT(*) AS books, SUM(COALESCE(b.page_count, 0)) AS pages
           FROM reading_sessions rs JOIN books b ON b.id = rs.book_id WHERE b.library = ? GROUP BY year ORDER BY year ASC`,
          library
        );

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

// ---------- Checkout / borrower stats ----------

async function buildCheckoutStats({ from, to, library } = {}) {
  const lib = await cleanLibrary(library);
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
  const entries = await dbAll(sql, ...params);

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

app.get('/api/checkout-stats', async (req, res) => {
  const from = (req.query.from || '').trim() || null;
  const to = (req.query.to || '').trim() || null;
  res.json(await buildCheckoutStats({ from, to, library: req.query.library }));
});

// ---------- Book nooks ----------
// Mirrors the block in server.js. The difference is where the bytes come
// from: there it is a hand-signed request to R2's S3 endpoint, here it is the
// MODELS binding in wrangler.jsonc, so the bucket never has to be public and
// no keys exist anywhere.
//
// Two objects per nook — the master the user uploaded, and a shelf-size bake
// beside it under web/, written by tools/bake-nooks.mjs and by nothing else.
// The shelf draws the bake; opening a nook full-size streams the master.

/* '3d-models/foo.glb' -> '3d-models/web/foo.glb'. A rule rather than a second
   column, so the two can never fall out of step. */
function webKeyFor(objectKey) {
  const i = objectKey.lastIndexOf('/');
  return i < 0 ? 'web/' + objectKey : objectKey.slice(0, i) + '/web/' + objectKey.slice(i + 1);
}

const NOOK_PLACEMENTS_SQL =
  `SELECT p.id, p.library, p.position, p.model_id, m.slug, m.name, m.aspect, m.glow,
          m.master_bytes, m.web_bytes
     FROM nook_placements p
     JOIN nook_models m ON m.id = p.model_id
    WHERE p.library = ?
    ORDER BY p.position ASC, p.id ASC`;

async function sendModel(res, objectKey) {
  if (!env.MODELS) {
    return res.status(503).json({ error: 'No models bucket is bound.' });
  }
  const object = await env.MODELS.get(objectKey);
  if (!object) return res.status(404).json({ error: 'No such model file.' });

  res.setHeader('Content-Type', 'model/gltf-binary');
  // A baked nook never changes without changing name, so this is safe to keep
  // for a year — a returning visitor never re-downloads one.
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  if (object.size != null) res.setHeader('Content-Length', String(object.size));
  if (object.httpEtag) res.setHeader('ETag', object.httpEtag);
  res.end(Buffer.from(await object.arrayBuffer()));
}

app.get('/api/nooks/:slug/model.glb', async (req, res) => {
  const model = await dbGet('SELECT * FROM nook_models WHERE slug = ?', req.params.slug);
  if (!model) return res.status(404).json({ error: 'No such nook.' });
  await sendModel(res, webKeyFor(model.object_key));
});

app.get('/api/nooks/:slug/master.glb', async (req, res) => {
  const model = await dbGet('SELECT * FROM nook_models WHERE slug = ?', req.params.slug);
  if (!model) return res.status(404).json({ error: 'No such nook.' });
  await sendModel(res, model.object_key);
});

app.get('/api/nooks', async (req, res) => {
  const library = await cleanLibrary(req.query.library);
  res.json({
    library,
    models: await dbAll(
      'SELECT * FROM nook_models ORDER BY sort_order ASC, name COLLATE NOCASE ASC'
    ),
    placements: await dbAll(NOOK_PLACEMENTS_SQL, library)
  });
});

app.post('/api/nooks/placements', async (req, res) => {
  const library = await cleanLibrary(req.body.library);
  const model = await dbGet('SELECT * FROM nook_models WHERE slug = ?',
                            String(req.body.slug || '').trim());
  if (!model) return res.status(400).json({ error: 'No such nook.' });
  const position = Math.max(0, Math.round(Number(req.body.position) || 0));
  await dbRun('INSERT INTO nook_placements (library, model_id, position) VALUES (?, ?, ?)',
              library, model.id, position);
  res.json({ library, placements: await dbAll(NOOK_PLACEMENTS_SQL, library) });
});

app.post('/api/nooks/placements/:id', async (req, res) => {
  const row = await dbGet('SELECT * FROM nook_placements WHERE id = ?', req.params.id);
  if (!row) return res.status(404).json({ error: 'No such placement.' });
  const position = Math.max(0, Math.round(Number(req.body.position) || 0));
  await dbRun('UPDATE nook_placements SET position = ? WHERE id = ?', position, row.id);
  res.json({ library: row.library, placements: await dbAll(NOOK_PLACEMENTS_SQL, row.library) });
});

app.delete('/api/nooks/placements/:id', async (req, res) => {
  const row = await dbGet('SELECT * FROM nook_placements WHERE id = ?', req.params.id);
  if (!row) return res.status(404).json({ error: 'No such placement.' });
  await dbRun('DELETE FROM nook_placements WHERE id = ?', row.id);
  res.json({ library: row.library, placements: await dbAll(NOOK_PLACEMENTS_SQL, row.library) });
});

app.listen(3000);
export default httpServerHandler({ port: 3000 });
