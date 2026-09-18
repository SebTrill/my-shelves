// book-ui.js — shared between the library-hub page and shelf.html:
// the book card markup, shelf/tag/genre data fetching, and the book detail modal.
// Depends on common.js being loaded first.

let shelvesCache = [];
let tagsCache = [];
let genresCache = [];

const STATUS_LABEL = { unread: '📕 Unread', reading: '📖 Reading', read: '✓ Read' };

// ---------- Which view are we in? ----------
// Two ways to look at a list of books: standing on a shelf as spines (the
// default), or face-out as cards. The choice is the reader's and is
// remembered, so every list on every page agrees.
const BOOK_VIEW_KEY = 'myShelvesBookView';

function bookView() {
  try {
    return localStorage.getItem(BOOK_VIEW_KEY) === 'cards' ? 'cards' : 'spines';
  } catch (e) {
    return 'spines';
  }
}

function setBookView(view) {
  const next = view === 'cards' ? 'cards' : 'spines';
  try { localStorage.setItem(BOOK_VIEW_KEY, next); } catch (e) {}
  document.querySelectorAll('[data-view-switch] .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === next);
  });
  if (typeof window.__onBookViewChange === 'function') window.__onBookViewChange(next);
}

// ---------- Grouping a list of books into cases ----------
// A case is a bookcase with a name over it. How the books are divided
// between cases is the reader's choice, not the data's.
function lexileNumberOf(book) {
  const m = String(book.lexile || '').match(/(-?\d+)/);
  return m ? Number(m[1]) : null;
}

function surnameOf(book) {
  const a = String(book.authors || '').split(/[,;]/)[0].trim();
  if (!a) return 'Unknown';
  const parts = a.split(/\s+/);
  return parts[parts.length - 1] || a;
}

function groupBooks(books, mode, shelves) {
  if (!mode || mode === 'none') return [{ label: '', sub: '', books }];

  if (mode === 'author') {
    const sorted = books.slice().sort((a, b) => surnameOf(a).localeCompare(surnameOf(b)));
    const by = new Map();
    sorted.forEach((b) => {
      const key = (surnameOf(b)[0] || '?').toUpperCase();
      if (!by.has(key)) by.set(key, []);
      by.get(key).push(b);
    });
    return [...by.entries()].map(([label, list]) => ({ label, sub: '', books: list }));
  }

  if (mode === 'level') {
    const bands = [
      ['Up to 690L', (v) => v !== null && v < 700],
      ['700L – 899L', (v) => v !== null && v >= 700 && v < 900],
      ['900L and above', (v) => v !== null && v >= 900],
      ['No reading level yet', (v) => v === null],
    ];
    return bands
      .map(([label, test]) => ({ label, sub: '', books: books.filter((b) => test(lexileNumberOf(b))) }))
      .filter((g) => g.books.length);
  }

  // by bookshelf — a book filed on two shelves stands on both
  const groups = [];
  const shelved = new Set();
  (shelves || []).forEach((shelf) => {
    const list = books.filter((b) => (b.shelves || []).some((s) => String(s.id) === String(shelf.id)));
    list.forEach((b) => shelved.add(b.id));
    if (list.length) groups.push({ label: shelf.name, sub: '', books: list });
  });
  const rest = books.filter((b) => !shelved.has(b.id));
  if (rest.length) groups.push({ label: 'Not on a shelf', sub: '', books: rest });
  return groups.length ? groups : [{ label: '', sub: '', books }];
}

function caseSubtitle(list) {
  const levels = list.map(lexileNumberOf).filter((n) => n !== null);
  const titles = `${list.length} title${list.length === 1 ? '' : 's'}`;
  if (!levels.length) return titles;
  return `${titles} · ${Math.min(...levels)}L – ${Math.max(...levels)}L`;
}

// Renders a list of books into a container in whichever view is current.
// Callers pass the empty-state wording they want; everything else is shared.
function renderBookList(container, books, options = {}) {
  if (!container) return;
  const list = books || [];
  const empty = options.emptyText || 'Nothing here yet.';

  if (bookView() === 'spines' && window.Bookcase) {
    container.classList.add('as-bookcase');
    if (!list.length) {
      container.innerHTML = `<div class="empty">${escapeHtml(empty)}</div>`;
      return;
    }
    const groups = groupBooks(list, options.groupBy, options.shelves);
    if (groups.length === 1 && !groups[0].label) {
      window.Bookcase.render(container, list, {
        emptyText: empty,
        removable: options.removable !== false,
        // Nooks are pinned to a place in the book order, so they only mean
        // anything on the whole, ungrouped run. Grouping or filtering the
        // list moves every book past them, so they are left out rather than
        // shown somewhere they were never put.
        nooks: options.nooks,
        buildNook: options.buildNook,
        onNookRefused: options.onNookRefused
      });
      return;
    }
    container.innerHTML = '';
    groups.forEach((group, i) => {
      const kase = document.createElement('div');
      kase.className = 'case';
      const h = document.createElement('h2');
      h.className = 'case-label';
      h.textContent = group.label;
      const sub = document.createElement('div');
      sub.className = 'case-sub';
      sub.textContent = group.sub || caseSubtitle(group.books);
      const host = document.createElement('div');
      host.className = 'as-bookcase';
      kase.append(h, sub, host);
      container.appendChild(kase);
      window.Bookcase.render(host, group.books, { emptyText: empty, removable: options.removable !== false });
    });
    return;
  }

  container.classList.remove('as-bookcase');
  container.innerHTML = list.length
    ? list.map(bookCard).join('')
    : `<div class="empty">${escapeHtml(empty)}</div>`;
}

// Wires up a Spines / Cards switch and calls back when it changes.
function initViewSwitch(el, onChange) {
  if (!el) return;
  el.dataset.viewSwitch = '';
  el.innerHTML = `
    <button type="button" class="seg-btn" data-view="spines" title="Show books as spines on a shelf">▊▍▊ Spines</button>
    <button type="button" class="seg-btn" data-view="cards" title="Show books as cover cards">▦ Cards</button>`;
  el.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === bookView());
    btn.addEventListener('click', () => {
      if (btn.dataset.view === bookView()) return;
      setBookView(btn.dataset.view);
      if (typeof onChange === 'function') onChange(bookView());
    });
  });
}

// ---------- Book card ----------
function bookCard(book) {
  const outBadge =
    book.status === 'checked_out'
      ? `<span class="status-badge">Out: ${escapeHtml(book.borrower || '?')}</span>`
      : '';
  let statusBadge = '';
  if (book.reading_status === 'read') statusBadge = `<span class="read-badge" title="Read">✓</span>`;
  else if (book.reading_status === 'reading') statusBadge = `<span class="reading-badge" title="Currently reading">📖</span>`;

  const cover = book.cover_url
    ? `<div class="cover" style="background-image:url('${book.cover_url}')">${statusBadge}${outBadge}</div>`
    : `<div class="cover">${escapeHtml(book.title || 'No cover')}${statusBadge}${outBadge}</div>`;

  const ratingRow = book.rating
    ? `<div class="card-rating">${'★'.repeat(book.rating)}${'☆'.repeat(5 - book.rating)}</div>`
    : '';

  const genreChip = book.genre ? `<span class="genre-chip">${escapeHtml(book.genre)}</span>` : '';

  const tags = book.tags || [];
  const shownTags = tags.slice(0, 3);
  const extra = tags.length - shownTags.length;
  const tagsRow =
    tags.length || genreChip
      ? `<div class="tags-row">${genreChip}${shownTags
          .map((t) => `<span class="tag-chip">${escapeHtml(t.name)}</span>`)
          .join('')}${extra > 0 ? `<span class="tag-chip more">+${extra}</span>` : ''}</div>`
      : '';

  // Copy line: only shown for titles you own more than one of, where the
  // in-library / checked-out split is information rather than noise.
  const copies = Number(book.copies) || 1;
  const out = Number(book.checked_out_count) || 0;
  const inLibrary = book.available_count == null ? copies - out : Number(book.available_count);
  const copiesRow =
    copies > 1
      ? `<div class="copies-row">
           <span class="copies-total">${copies} copies</span>
           <span class="copies-split">${inLibrary} in · ${out} out</span>
         </div>`
      : '';

  return `
    <div class="card" data-id="${book.id}">
      <button class="remove" title="Remove from library" data-id="${book.id}">✕</button>
      <span class="card-select" title="Select this book"><input type="checkbox" class="card-select-box" data-select="${book.id}" /></span>
      ${cover}
      <div class="info">
        <div class="title">${escapeHtml(book.title || 'Untitled')}</div>
        <div class="authors">${escapeHtml(book.authors || '')}</div>
        <div class="card-isbn">${escapeHtml(book.isbn && !String(book.isbn).startsWith('manual-') ? book.isbn : '')}</div>
        ${copiesRow}
        ${ratingRow}
        ${tagsRow}
      </div>
    </div>
  `;
}

// A smaller card for the horizontal "shelf row" on the Bookshelves tab.
function shelfRowBookCard(book) {
  let statusBadge = '';
  if (book.reading_status === 'read') statusBadge = `<span class="read-badge small" title="Read">✓</span>`;
  else if (book.reading_status === 'reading') statusBadge = `<span class="reading-badge small" title="Currently reading">📖</span>`;
  const cover = book.cover_url
    ? `<div class="cover" style="background-image:url('${book.cover_url}')">${statusBadge}</div>`
    : `<div class="cover">${escapeHtml(book.title || 'No cover')}${statusBadge}</div>`;
  return `
    <div class="shelf-row-book" data-id="${book.id}" title="${escapeHtml(book.title || 'Untitled')}">
      ${cover}
      <div class="shelf-row-book-title">${escapeHtml(book.title || 'Untitled')}</div>
    </div>
  `;
}

function buildBooksUrl(base, { q, status, shelfId, tag, genre, library, grade, lexileMin, lexileMax, sort } = {}) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (status) params.set('status', status);
  if (shelfId) params.set('shelf', shelfId);
  if (tag) params.set('tag', tag);
  if (genre) params.set('genre', genre);
  if (library) params.set('library', library);
  if (grade) params.set('grade', grade);
  if (lexileMin) params.set('lexile_min', lexileMin);
  if (lexileMax) params.set('lexile_max', lexileMax);
  if (sort) params.set('sort', sort);
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

// ---------- Shelves / tags / genres data ----------
async function fetchShelves(library) {
  const res = await fetch(`/api/shelves?library=${encodeURIComponent(library || 'personal')}`);
  shelvesCache = await res.json();
  return shelvesCache;
}

// Fetches tags and (if present on the page) populates every element with
// class "tag-filter-select" plus the #tag-suggestions datalist used by the
// modal's tag input.
async function fetchTags(library) {
  const res = await fetch(`/api/tags?library=${encodeURIComponent(library || 'personal')}`);
  tagsCache = await res.json();

  document.querySelectorAll('.tag-filter-select').forEach((tagFilterEl) => {
    const currentTag = tagFilterEl.value;
    tagFilterEl.innerHTML =
      `<option value="">All tags</option>` +
      tagsCache
        .map((t) => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)} (${t.book_count})</option>`)
        .join('');
    if (tagsCache.some((t) => t.name === currentTag)) tagFilterEl.value = currentTag;
  });

  const tagSuggestionsEl = document.getElementById('tag-suggestions');
  if (tagSuggestionsEl) {
    tagSuggestionsEl.innerHTML = tagsCache.map((t) => `<option value="${escapeHtml(t.name)}"></option>`).join('');
  }

  return tagsCache;
}

// Fetches genres and populates every element with class "genre-filter-select"
// plus the #genre-suggestions datalist used by the modal's genre input.
async function fetchGenres(library) {
  const res = await fetch(`/api/genres?library=${encodeURIComponent(library || 'personal')}`);
  genresCache = await res.json();

  document.querySelectorAll('.genre-filter-select').forEach((genreFilterEl) => {
    const currentGenre = genreFilterEl.value;
    genreFilterEl.innerHTML =
      `<option value="">All genres</option>` +
      genresCache
        .map((g) => `<option value="${escapeHtml(g.genre)}">${escapeHtml(g.genre)} (${g.book_count})</option>`)
        .join('');
    if (genresCache.some((g) => g.genre === currentGenre)) genreFilterEl.value = currentGenre;
  });

  const genreSuggestionsEl = document.getElementById('genre-suggestions');
  if (genreSuggestionsEl) {
    genreSuggestionsEl.innerHTML = genresCache.map((g) => `<option value="${escapeHtml(g.genre)}"></option>`).join('');
  }

  return genresCache;
}

async function createShelf(name, library) {
  const clean = (name || '').trim();
  if (!clean) return null;
  const res = await fetch('/api/shelves', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: clean, library: library || 'personal' }),
  });
  const data = await res.json();
  await fetchShelves(library);
  return data;
}

// Resize an uploaded image file down to a reasonable max dimension and
// return it as a JPEG data: URL, so covers don't bloat the database.
function resizeImageFile(file, maxDim = 480, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Could not read that image.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ---------- Book detail modal ----------
// Wires up the modal markup shared by every page that shows a book detail
// popup. `onChange` is called (awaited) after any mutation so the calling
// page can refresh whatever grid/list it's showing. `library` scopes the
// shelves/tags/genres fetches this modal triggers on its own — pass a fixed
// library slug when every book on the page is already scoped to one library,
// or omit it (or pass a function) to resolve per-book, which pages showing
// books from several libraries at once (Home, Checkout) need. `context`
// controls which tabs show: 'library' (default) shows Reading/Details/Notes;
// 'checkout' shows just Details plus a new Borrowing-history tab.
function initBookModal({ onChange, library, context = 'library' } = {}) {
  const modalOverlay = document.getElementById('book-modal');
  const modalClose = document.getElementById('modal-close');
  const modalCover = document.getElementById('modal-cover');
  const modalTitle = document.getElementById('modal-title');
  const modalAuthors = document.getElementById('modal-authors');

  const modalCoverEditBtn = document.getElementById('modal-cover-edit-btn');
  const modalCoverEditPanel = document.getElementById('modal-cover-edit-panel');
  const modalCoverUrlInput = document.getElementById('modal-cover-url-input');
  const modalCoverUploadInput = document.getElementById('modal-cover-upload-input');
  const modalCoverPreviewRow = document.getElementById('modal-cover-preview-row');
  const modalCoverPreview = document.getElementById('modal-cover-preview');
  const modalCoverSaveBtn = document.getElementById('modal-cover-save');
  const modalCoverRemoveBtn = document.getElementById('modal-cover-remove');
  const modalCoverCancelBtn = document.getElementById('modal-cover-cancel');

  const modalTabsEl = document.getElementById('modal-tabs');
  const modalTabPanels = document.querySelectorAll('.modal-tab-panel');

  const modalStatusToggle = document.getElementById('modal-status-toggle');
  const modalReadingMeta = document.getElementById('modal-reading-meta');
  const modalReadingDateEdit = document.getElementById('modal-reading-date-edit');
  const modalStartedInput = document.getElementById('modal-started-input');
  const modalStartedSaveBtn = document.getElementById('modal-started-save');
  const modalReadingHistory = document.getElementById('modal-reading-history');

  const modalRatingEl = document.getElementById('modal-rating');

  const modalNotesEl = document.getElementById('modal-notes');
  const modalNotesSaveBtn = document.getElementById('modal-notes-save');

  const modalIsbnEl = document.getElementById('modal-isbn');
  const modalCopiesEl = document.getElementById('modal-copies');
  const modalSynopsisEditEl = document.getElementById('modal-synopsis-edit');
  const modalSynopsisInput = document.getElementById('modal-synopsis-input');
  const modalSynopsisSave = document.getElementById('modal-synopsis-save');
  const modalBookFactsEl = document.getElementById('modal-book-facts');
  const modalSynopsisEl = document.getElementById('modal-synopsis');
  const modalCategoriesEl = document.getElementById('modal-categories');
  const modalCategoriesSection = document.getElementById('modal-categories-section');
  const modalBookInfoSection = document.getElementById('modal-bookinfo-section');
  const modalLexileInput = document.getElementById('modal-lexile-input');
  const modalGradeInput = document.getElementById('modal-grade-input');
  const modalReadingLevelSave = document.getElementById('modal-reading-level-save');
  const modalGenreInput = document.getElementById('modal-genre-input');
  const modalFictionType = document.getElementById('modal-fiction-type');
  const modalGenreSaveBtn = document.getElementById('modal-genre-save');

  const modalTagsEl = document.getElementById('modal-tags');
  const modalTagForm = document.getElementById('modal-tag-form');
  const modalTagInput = document.getElementById('modal-tag-input');
  const modalShelvesEl = document.getElementById('modal-shelves');
  const modalStatusEl = document.getElementById('modal-status');
  const modalBorrowHistory = document.getElementById('modal-borrow-history');

  const modalTabReading = modalTabsEl.querySelector('[data-modal-tab="reading"]');
  const modalTabNotes = modalTabsEl.querySelector('[data-modal-tab="notes"]');
  const modalTabBorrowing = modalTabsEl.querySelector('[data-modal-tab="borrowing"]');

  let currentModalBook = null;
  let editingSessionId = null; // reading-history row currently in edit mode
  let addingSession = false; // true while the "log a past read" row is open
  let editingCheckoutId = null; // borrow-history row currently in edit mode
  let addingCheckout = false; // true while the "log a past borrow" row is open
  let pendingCoverValue = null; // set once the user picks/types a new cover, before Save

  // Resolve the library to scope shelves/tags/genres fetches to for a given
  // book — a fixed slug if the page passed one, otherwise the book's own.
  function resolveLibrary(book) {
    if (typeof library === 'function') return library(book) || 'all';
    return library || (book && book.library) || 'all';
  }

  function applyContextVisibility() {
    const isCheckout = context === 'checkout';
    if (modalTabReading) modalTabReading.style.display = isCheckout ? 'none' : '';
    if (modalTabNotes) modalTabNotes.style.display = isCheckout ? 'none' : '';
    if (modalTabBorrowing) modalTabBorrowing.style.display = isCheckout ? '' : 'none';
  }

  function showModalStatus(message, type = 'pending') {
    modalStatusEl.textContent = message;
    modalStatusEl.className = `modal-status ${type}`;
  }

  function fmtDate(d) {
    if (!d) return '';
    const dt = new Date(d + 'T00:00:00');
    return dt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  // ---------- Tabs ----------
  function activateModalTab(name) {
    modalTabsEl.querySelectorAll('.modal-tab-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.modalTab === name));
    modalTabPanels.forEach((panel) => panel.classList.toggle('active', panel.dataset.modalPanel === name));
  }
  modalTabsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.modal-tab-btn');
    if (!btn) return;
    activateModalTab(btn.dataset.modalTab);
  });

  // ---------- Cover edit ----------
  function closeCoverEditPanel() {
    modalCoverEditPanel.classList.remove('active');
    modalCoverPreviewRow.style.display = 'none';
    pendingCoverValue = null;
    modalCoverUploadInput.value = '';
  }

  modalCoverEditBtn.addEventListener('click', () => {
    if (modalCoverEditPanel.classList.contains('active')) {
      closeCoverEditPanel();
      return;
    }
    modalCoverEditPanel.classList.add('active');
    const current = (currentModalBook && currentModalBook.cover_url) || '';
    modalCoverUrlInput.value = current.startsWith('data:') ? '' : current;
    modalCoverUrlInput.placeholder = current.startsWith('data:')
      ? 'Custom uploaded image — type a URL or upload a new one to replace it'
      : 'Paste an image URL…';
    modalCoverPreviewRow.style.display = 'none';
    pendingCoverValue = null;
  });

  modalCoverCancelBtn.addEventListener('click', closeCoverEditPanel);

  modalCoverUrlInput.addEventListener('input', () => {
    pendingCoverValue = modalCoverUrlInput.value.trim();
    modalCoverPreviewRow.style.display = 'none';
  });

  modalCoverUploadInput.addEventListener('change', async () => {
    const file = modalCoverUploadInput.files && modalCoverUploadInput.files[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageFile(file);
      pendingCoverValue = dataUrl;
      modalCoverUrlInput.value = '';
      modalCoverPreview.style.backgroundImage = `url('${dataUrl}')`;
      modalCoverPreviewRow.style.display = 'flex';
    } catch (err) {
      showModalStatus(err.message || 'Could not read that image.', 'err');
    }
  });

  modalCoverSaveBtn.addEventListener('click', async () => {
    if (!currentModalBook) return;
    const value = pendingCoverValue !== null ? pendingCoverValue : modalCoverUrlInput.value.trim();
    modalCoverSaveBtn.disabled = true;
    try {
      const res = await fetch(`/api/books/${currentModalBook.id}/cover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cover_url: value }),
      });
      const data = await res.json();
      if (!res.ok) {
        showModalStatus(data.error || 'Could not save cover.', 'err');
        return;
      }
      closeCoverEditPanel();
      await refreshAfterChange(data.book);
      showModalStatus('Cover updated ✓', 'ok');
    } catch (err) {
      showModalStatus('Network error — is the server running?', 'err');
    } finally {
      modalCoverSaveBtn.disabled = false;
    }
  });

  modalCoverRemoveBtn.addEventListener('click', async () => {
    if (!currentModalBook) return;
    try {
      const res = await fetch(`/api/books/${currentModalBook.id}/cover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cover_url: '' }),
      });
      const data = await res.json();
      if (!res.ok) {
        showModalStatus(data.error || 'Could not remove cover.', 'err');
        return;
      }
      closeCoverEditPanel();
      await refreshAfterChange(data.book);
    } catch (err) {
      showModalStatus('Network error — is the server running?', 'err');
    }
  });

  // ---------- Render ----------
  function render() {
    const book = currentModalBook;
    if (!book) return;

    modalCover.style.backgroundImage = book.cover_url ? `url('${book.cover_url}')` : 'none';
    modalCover.textContent = book.cover_url ? '' : book.title || 'No cover';
    modalTitle.textContent = book.title || 'Untitled';
    modalAuthors.textContent = book.authors || '';

    // Reading status
    modalStatusToggle.querySelectorAll('button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.status === book.reading_status);
    });
    if (book.reading_status === 'reading' && book.reading_started_at) {
      modalReadingMeta.textContent = `Started reading on ${fmtDate(book.reading_started_at)}`;
      modalReadingDateEdit.style.display = '';
      modalStartedInput.value = book.reading_started_at;
    } else {
      modalReadingMeta.textContent = '';
      modalReadingDateEdit.style.display = 'none';
    }

    const sessions = book.sessions || [];
    const addRow = addingSession
      ? `
          <div class="reading-history-row editing" data-session-id="new">
            <label>Start <input type="date" class="rh-start-input" /></label>
            <label>Finish <input type="date" class="rh-finish-input" /></label>
            <button class="rh-add-save-btn" type="button">Save</button>
            <button class="rh-add-cancel-btn ghost-btn" type="button">Cancel</button>
          </div>
        `
      : '';
    modalReadingHistory.innerHTML =
      `
        <div class="reading-history-label-row">
          <div class="reading-history-label">Reading history</div>
          <button class="reading-history-add-btn" type="button" title="Log another time you read this book">+ Add a read</button>
        </div>
      ` +
      addRow +
      sessions
        .map((s) => {
          if (editingSessionId === s.id) {
            return `
              <div class="reading-history-row editing" data-session-id="${s.id}">
                <label>Start <input type="date" class="rh-start-input" value="${s.started_at}" /></label>
                <label>Finish <input type="date" class="rh-finish-input" value="${s.finished_at}" /></label>
                <button class="rh-save-btn" data-session-id="${s.id}" type="button">Save</button>
                <button class="rh-cancel-btn ghost-btn" type="button">Cancel</button>
              </div>
            `;
          }
          return `
            <div class="reading-history-row" data-session-id="${s.id}">
              <span class="reading-history-dates">${fmtDate(s.started_at)} → ${fmtDate(s.finished_at)} <span class="reading-history-days">(${s.duration_days} day${s.duration_days === 1 ? '' : 's'})</span></span>
              <span class="reading-history-actions">
                <button class="reading-history-edit-btn" data-session-id="${s.id}" type="button" title="Edit these dates">✎</button>
                <button class="reading-history-delete-btn" data-session-id="${s.id}" type="button" title="Delete this reading session">🗑</button>
              </span>
            </div>
          `;
        })
        .join('') +
      (sessions.length === 0 && !addingSession
        ? `<p class="reading-history-empty">No past reads logged yet.</p>`
        : '');

    // Rating
    const rating = book.rating || 0;
    modalRatingEl.innerHTML = [1, 2, 3, 4, 5]
      .map((n) => `<span class="star${n <= rating ? ' filled' : ''}" data-star="${n}">${n <= rating ? '★' : '☆'}</span>`)
      .join('') + (rating ? `<span class="star-clear" title="Clear rating">Clear</span>` : '');

    // Notes
    modalNotesEl.value = book.notes || '';

    // About this book — page count and publication facts, then the synopsis.
    const facts = [];
    if (book.page_count) facts.push(`${book.page_count} pages`);
    if (book.publisher) facts.push(escapeHtml(book.publisher));
    if (book.published_date) facts.push(escapeHtml(book.published_date));
    // ISBN sits under the author line in the header, where it's useful for
    // looking a book up or checking a shelf copy against the record.
    if (modalIsbnEl) {
      const isbn = book.isbn && !String(book.isbn).startsWith('manual-') ? book.isbn : '';
      modalIsbnEl.textContent = isbn ? `ISBN ${isbn}` : '';
      modalIsbnEl.style.display = isbn ? '' : 'none';
    }

    // Copies summary in the header, for titles with more than one.
    if (modalCopiesEl) {
      const copies = Number(book.copies) || 1;
      const out = Number(book.checked_out_count) || 0;
      const inLib = book.available_count == null ? copies - out : Number(book.available_count);
      modalCopiesEl.textContent = copies > 1 ? `${copies} copies — ${inLib} in library, ${out} checked out` : '';
      modalCopiesEl.style.display = copies > 1 ? '' : 'none';
    }

    if (modalBookFactsEl) {
      modalBookFactsEl.innerHTML = facts.length
        ? facts.map((f) => `<span class="book-fact">${f}</span>`).join('')
        : '';
    }
    // Synopsis: shown as text when we have one, and as an editable box when we
    // don't — a lookup that came back empty shouldn't leave a dead end.
    const synopsis = (book.description || '').trim();
    if (modalSynopsisEl) {
      modalSynopsisEl.textContent = synopsis;
      modalSynopsisEl.style.display = synopsis ? '' : 'none';
      modalSynopsisEl.classList.remove('empty-hint');
    }
    if (modalSynopsisEditEl) {
      modalSynopsisEditEl.style.display = synopsis ? 'none' : '';
      if (!synopsis && modalSynopsisInput) modalSynopsisInput.value = '';
    }
    // The section always shows now — even with no facts, it carries the
    // synopsis editor.
    if (modalBookInfoSection) modalBookInfoSection.style.display = '';

    // Categories as the lookup reported them — read-only reference data,
    // unlike the editable Genre field below. The server stores them already
    // ranked best-first, so the ten shown are the ten most useful ones; some
    // books carry dozens, which would otherwise bury the rest of the tab.
    if (modalCategoriesEl) {
      const categories = (book.categories || '')
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);

      const CATEGORY_LIMIT = 10;
      const shown = categories.slice(0, CATEGORY_LIMIT);
      const hidden = categories.slice(CATEGORY_LIMIT);

      const chips = (list) => list.map((c) => `<span class="tag-chip static">${escapeHtml(c)}</span>`).join('');

      if (!categories.length) {
        modalCategoriesEl.innerHTML = `<span class="empty-hint">No categories came back for this book.</span>`;
      } else {
        modalCategoriesEl.innerHTML =
          chips(shown) +
          // The toggle only exists when something is actually hidden behind it.
          (hidden.length
            ? `<button class="category-more-btn" type="button" aria-expanded="false">+${hidden.length} more</button>
               <span class="category-overflow" hidden>${chips(hidden)}</span>`
            : '');
      }
      if (modalCategoriesSection) modalCategoriesSection.style.display = categories.length ? '' : 'none';
    }

    // Reading level (editable)
    if (modalLexileInput) modalLexileInput.value = book.lexile || '';
    if (modalGradeInput) modalGradeInput.value = book.grade_level || '';

    // Genre
    modalGenreInput.value = book.genre || '';
    modalFictionType.value = book.fiction_type || 'Unknown';

    const tags = book.tags || [];
    modalTagsEl.innerHTML = tags.length
      ? tags
          .map(
            (t) =>
              `<span class="tag-chip">${escapeHtml(t.name)} <span class="tag-remove" data-tag-id="${t.id}" title="Remove tag">✕</span></span>`
          )
          .join('')
      : `<span class="empty-hint">No tags yet.</span>`;

    const bookShelfIds = new Set((book.shelves || []).map((s) => s.id));
    modalShelvesEl.innerHTML = shelvesCache.length
      ? shelvesCache
          .map(
            (shelf) => `
              <label>
                <input type="checkbox" data-shelf-id="${shelf.id}" ${bookShelfIds.has(shelf.id) ? 'checked' : ''} />
                ${escapeHtml(shelf.name)}
              </label>
            `
          )
          .join('')
      : `<span class="empty-hint">No bookshelves yet — create one from the Library page.</span>`;

    renderBorrowHistory();

    showModalStatus('');
  }

  // ---------- Borrowing history (checkout context) ----------
  function renderBorrowHistory() {
    if (!modalBorrowHistory) return;
    const book = currentModalBook;
    if (!book) return;
    const history = book.checkoutHistory || [];

    const currentBanner =
      book.status === 'checked_out'
        ? `<div class="borrow-history-current">Currently checked out to <strong>${escapeHtml(book.borrower || 'someone')}</strong>${book.due_at ? ` — due ${escapeHtml(book.due_at)}` : ''}</div>`
        : '';

    const summary = `
      <div class="borrow-history-summary">
        <span><strong>${history.length}</strong> time${history.length === 1 ? '' : 's'} borrowed</span>
        <span><strong>${book.borrowerCount || 0}</strong> different borrower${(book.borrowerCount || 0) === 1 ? '' : 's'}</span>
      </div>
    `;

    const ratingOptions = (selected) =>
      `<option value="">—</option>` + [1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${selected === n ? 'selected' : ''}>${n} ★</option>`).join('');

    const addRow = addingCheckout
      ? `
          <div class="borrow-history-row editing" data-history-id="new">
            <label>Borrower <input type="text" class="bh-borrower-input" placeholder="Name" autocomplete="off" /></label>
            <label>Checked out <input type="date" class="bh-checkedout-input" /></label>
            <label>Returned <input type="date" class="bh-returned-input" /></label>
            <label>Their rating <select class="bh-rating-input">${ratingOptions(null)}</select></label>
            <label class="bh-notes-label">Their notes <textarea class="bh-notes-input" rows="2" placeholder="What they thought…"></textarea></label>
            <div class="bh-row-actions">
              <button class="bh-add-save-btn" type="button">Save</button>
              <button class="bh-add-cancel-btn ghost-btn" type="button">Cancel</button>
            </div>
          </div>
        `
      : '';

    const rows = history
      .map((h) => {
        const outDate = (h.checked_out_at || '').slice(0, 10);
        const backDate = (h.returned_at || '').slice(0, 10);
        if (editingCheckoutId === h.id) {
          return `
            <div class="borrow-history-row editing" data-history-id="${h.id}">
              <label>Borrower <input type="text" class="bh-borrower-input" value="${escapeHtml(h.borrower)}" autocomplete="off" /></label>
              <label>Checked out <input type="date" class="bh-checkedout-input" value="${outDate}" /></label>
              <label>Returned <input type="date" class="bh-returned-input" value="${backDate}" /></label>
              <label>Their rating <select class="bh-rating-input">${ratingOptions(h.rating)}</select></label>
              <label class="bh-notes-label">Their notes <textarea class="bh-notes-input" rows="2">${escapeHtml(h.notes || '')}</textarea></label>
              <div class="bh-row-actions">
                <button class="bh-save-btn" data-history-id="${h.id}" type="button">Save</button>
                <button class="bh-cancel-btn ghost-btn" type="button">Cancel</button>
              </div>
            </div>
          `;
        }
        const stars = h.rating ? `<span class="borrow-history-stars">${'★'.repeat(h.rating)}${'☆'.repeat(5 - h.rating)}</span>` : '';
        return `
          <div class="borrow-history-row" data-history-id="${h.id}">
            <div class="borrow-history-main">
              <span class="borrow-history-borrower">${escapeHtml(h.borrower)}</span>
              <span class="borrow-history-dates">${fmtDate(outDate)} → ${h.returned_at ? fmtDate(backDate) : 'still out'}</span>
              ${stars}
              <span class="reading-history-actions">
                <button class="borrow-history-edit-btn" data-history-id="${h.id}" type="button" title="Edit this entry">✎</button>
                <button class="borrow-history-delete-btn" data-history-id="${h.id}" type="button" title="Delete this entry">🗑</button>
              </span>
            </div>
            ${h.notes ? `<div class="borrow-history-notes">${escapeHtml(h.notes)}</div>` : ''}
          </div>
        `;
      })
      .join('');

    modalBorrowHistory.innerHTML =
      currentBanner +
      `
        <div class="reading-history-label-row">
          <div class="reading-history-label">Borrowing history</div>
          <button class="borrow-history-add-btn" type="button" title="Log a past borrow">+ Log a borrow</button>
        </div>
      ` +
      summary +
      addRow +
      rows +
      (history.length === 0 && !addingCheckout ? `<p class="reading-history-empty">No borrows logged yet.</p>` : '');
  }

  function open(book) {
    currentModalBook = book;
    editingSessionId = null;
    addingSession = false;
    editingCheckoutId = null;
    addingCheckout = false;
    closeCoverEditPanel();
    applyContextVisibility();
    activateModalTab(context === 'checkout' ? 'details' : 'reading');
    render();
    modalOverlay.classList.add('active');
    // Shelves/tags/genres are scoped per-library — refetch for whichever
    // library this book actually belongs to before the Details tab renders
    // its shelf checkboxes, in case the caller didn't already have the
    // right library's data cached (Home and Checkout mix books from several
    // libraries on one page).
    const lib = resolveLibrary(book);
    Promise.all([fetchShelves(lib), fetchTags(lib), fetchGenres(lib)]).then(() => {
      if (currentModalBook === book) render();
    });
  }

  function close() {
    modalOverlay.classList.remove('active');
    currentModalBook = null;
    editingSessionId = null;
    addingSession = false;
    editingCheckoutId = null;
    addingCheckout = false;
  }

  modalClose.addEventListener('click', close);
  modalOverlay.addEventListener('click', (e) => {
    if (e.target === modalOverlay) close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalOverlay.classList.contains('active')) close();
  });

  async function refreshAfterChange(updatedBook) {
    currentModalBook = updatedBook;
    render();
    const lib = resolveLibrary(updatedBook);
    await fetchShelves(lib);
    await fetchTags(lib);
    await fetchGenres(lib);
    if (typeof onChange === 'function') await onChange();
  }

  modalStatusToggle.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn || !currentModalBook) return;
    modalStatusToggle.querySelectorAll('button').forEach((b) => (b.disabled = true));
    try {
      const res = await fetch(`/api/books/${currentModalBook.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: btn.dataset.status }),
      });
      const data = await res.json();
      if (!res.ok) {
        showModalStatus(data.error || 'Could not update.', 'err');
        return;
      }
      await refreshAfterChange(data.book);
    } catch (err) {
      showModalStatus('Network error — is the server running?', 'err');
    } finally {
      modalStatusToggle.querySelectorAll('button').forEach((b) => (b.disabled = false));
    }
  });

  // Editable "Started reading on…" date.
  modalStartedSaveBtn.addEventListener('click', async () => {
    if (!currentModalBook) return;
    modalStartedSaveBtn.disabled = true;
    try {
      const res = await fetch(`/api/books/${currentModalBook.id}/reading-started`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ started_at: modalStartedInput.value }),
      });
      const data = await res.json();
      if (!res.ok) {
        showModalStatus(data.error || 'Could not update the start date.', 'err');
        return;
      }
      await refreshAfterChange(data.book);
      showModalStatus('Start date updated ✓', 'ok');
    } catch (err) {
      showModalStatus('Network error — is the server running?', 'err');
    } finally {
      modalStartedSaveBtn.disabled = false;
    }
  });

  // Editable reading-history rows (past sessions) — click the pencil to edit
  // either date, in case a status change was logged on the wrong day. The
  // "+ Add a read" button lets you log a re-read (or any past read the app
  // never tracked) by hand; the trash button removes a session entirely.
  modalReadingHistory.addEventListener('click', async (e) => {
    const addBtn = e.target.closest('.reading-history-add-btn');
    if (addBtn) {
      addingSession = true;
      editingSessionId = null;
      render();
      return;
    }
    const addCancelBtn = e.target.closest('.rh-add-cancel-btn');
    if (addCancelBtn) {
      addingSession = false;
      render();
      return;
    }
    const addSaveBtn = e.target.closest('.rh-add-save-btn');
    if (addSaveBtn && currentModalBook) {
      const row = addSaveBtn.closest('.reading-history-row');
      const startedAt = row.querySelector('.rh-start-input').value;
      const finishedAt = row.querySelector('.rh-finish-input').value;
      addSaveBtn.disabled = true;
      try {
        const res = await fetch(`/api/books/${currentModalBook.id}/sessions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ started_at: startedAt, finished_at: finishedAt }),
        });
        const data = await res.json();
        if (!res.ok) {
          showModalStatus(data.error || 'Could not add this reading session.', 'err');
          return;
        }
        addingSession = false;
        await refreshAfterChange(data.book);
        showModalStatus('Reading session added ✓', 'ok');
      } catch (err) {
        showModalStatus('Network error — is the server running?', 'err');
      } finally {
        addSaveBtn.disabled = false;
      }
      return;
    }

    const editBtn = e.target.closest('.reading-history-edit-btn');
    if (editBtn) {
      editingSessionId = Number(editBtn.dataset.sessionId);
      render();
      return;
    }
    const cancelBtn = e.target.closest('.rh-cancel-btn');
    if (cancelBtn) {
      editingSessionId = null;
      render();
      return;
    }
    const saveBtn = e.target.closest('.rh-save-btn');
    if (saveBtn && currentModalBook) {
      const row = saveBtn.closest('.reading-history-row');
      const startedAt = row.querySelector('.rh-start-input').value;
      const finishedAt = row.querySelector('.rh-finish-input').value;
      saveBtn.disabled = true;
      try {
        const res = await fetch(`/api/books/${currentModalBook.id}/sessions/${saveBtn.dataset.sessionId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ started_at: startedAt, finished_at: finishedAt }),
        });
        const data = await res.json();
        if (!res.ok) {
          showModalStatus(data.error || 'Could not update this session.', 'err');
          return;
        }
        editingSessionId = null;
        await refreshAfterChange(data.book);
        showModalStatus('Reading session updated ✓', 'ok');
      } catch (err) {
        showModalStatus('Network error — is the server running?', 'err');
      } finally {
        saveBtn.disabled = false;
      }
      return;
    }

    const deleteBtn = e.target.closest('.reading-history-delete-btn');
    if (deleteBtn && currentModalBook) {
      if (!confirm('Delete this reading session? This can’t be undone.')) return;
      deleteBtn.disabled = true;
      try {
        const res = await fetch(`/api/books/${currentModalBook.id}/sessions/${deleteBtn.dataset.sessionId}`, {
          method: 'DELETE',
        });
        const data = await res.json();
        if (!res.ok) {
          showModalStatus(data.error || 'Could not delete this reading session.', 'err');
          return;
        }
        await refreshAfterChange(data.book);
        showModalStatus('Reading session deleted ✓', 'ok');
      } catch (err) {
        showModalStatus('Network error — is the server running?', 'err');
      } finally {
        deleteBtn.disabled = false;
      }
    }
  });

  // Borrowing history (checkout context) — same add/edit/delete pattern as
  // reading history above, but for who's borrowed the book and their own
  // notes/rating for that read.
  if (modalBorrowHistory) {
    modalBorrowHistory.addEventListener('click', async (e) => {
      const addBtn = e.target.closest('.borrow-history-add-btn');
      if (addBtn) {
        addingCheckout = true;
        editingCheckoutId = null;
        renderBorrowHistory();
        return;
      }
      const addCancelBtn = e.target.closest('.bh-add-cancel-btn');
      if (addCancelBtn) {
        addingCheckout = false;
        renderBorrowHistory();
        return;
      }
      const addSaveBtn = e.target.closest('.bh-add-save-btn');
      if (addSaveBtn && currentModalBook) {
        const row = addSaveBtn.closest('.borrow-history-row');
        const payload = {
          borrower: row.querySelector('.bh-borrower-input').value,
          checked_out_at: row.querySelector('.bh-checkedout-input').value,
          returned_at: row.querySelector('.bh-returned-input').value,
          notes: row.querySelector('.bh-notes-input').value,
          rating: row.querySelector('.bh-rating-input').value || null,
        };
        addSaveBtn.disabled = true;
        try {
          const res = await fetch(`/api/books/${currentModalBook.id}/checkout-history`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const data = await res.json();
          if (!res.ok) {
            showModalStatus(data.error || 'Could not log this borrow.', 'err');
            return;
          }
          addingCheckout = false;
          await refreshAfterChange(data.book);
          showModalStatus('Borrow logged ✓', 'ok');
        } catch (err) {
          showModalStatus('Network error — is the server running?', 'err');
        } finally {
          addSaveBtn.disabled = false;
        }
        return;
      }

      const editBtn = e.target.closest('.borrow-history-edit-btn');
      if (editBtn) {
        editingCheckoutId = Number(editBtn.dataset.historyId);
        addingCheckout = false;
        renderBorrowHistory();
        return;
      }
      const cancelBtn = e.target.closest('.bh-cancel-btn');
      if (cancelBtn) {
        editingCheckoutId = null;
        renderBorrowHistory();
        return;
      }
      const saveBtn = e.target.closest('.bh-save-btn');
      if (saveBtn && currentModalBook) {
        const row = saveBtn.closest('.borrow-history-row');
        const payload = {
          borrower: row.querySelector('.bh-borrower-input').value,
          checked_out_at: row.querySelector('.bh-checkedout-input').value,
          returned_at: row.querySelector('.bh-returned-input').value,
          notes: row.querySelector('.bh-notes-input').value,
          rating: row.querySelector('.bh-rating-input').value || null,
        };
        saveBtn.disabled = true;
        try {
          const res = await fetch(`/api/books/${currentModalBook.id}/checkout-history/${saveBtn.dataset.historyId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const data = await res.json();
          if (!res.ok) {
            showModalStatus(data.error || 'Could not update this entry.', 'err');
            return;
          }
          editingCheckoutId = null;
          await refreshAfterChange(data.book);
          showModalStatus('Borrow updated ✓', 'ok');
        } catch (err) {
          showModalStatus('Network error — is the server running?', 'err');
        } finally {
          saveBtn.disabled = false;
        }
        return;
      }

      const deleteBtn = e.target.closest('.borrow-history-delete-btn');
      if (deleteBtn && currentModalBook) {
        if (!confirm('Delete this borrowing entry? This can’t be undone.')) return;
        deleteBtn.disabled = true;
        try {
          const res = await fetch(`/api/books/${currentModalBook.id}/checkout-history/${deleteBtn.dataset.historyId}`, {
            method: 'DELETE',
          });
          const data = await res.json();
          if (!res.ok) {
            showModalStatus(data.error || 'Could not delete this entry.', 'err');
            return;
          }
          await refreshAfterChange(data.book);
          showModalStatus('Borrow entry deleted ✓', 'ok');
        } catch (err) {
          showModalStatus('Network error — is the server running?', 'err');
        } finally {
          deleteBtn.disabled = false;
        }
      }
    });
  }

  modalRatingEl.addEventListener('click', async (e) => {
    if (!currentModalBook) return;
    const clear = e.target.closest('.star-clear');
    const star = e.target.closest('.star');
    if (!clear && !star) return;
    const rating = clear ? null : Number(star.dataset.star);
    try {
      const res = await fetch(`/api/books/${currentModalBook.id}/rating`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating }),
      });
      const data = await res.json();
      if (!res.ok) {
        showModalStatus(data.error || 'Could not save rating.', 'err');
        return;
      }
      await refreshAfterChange(data.book);
    } catch (err) {
      showModalStatus('Network error — is the server running?', 'err');
    }
  });

  modalNotesSaveBtn.addEventListener('click', async () => {
    if (!currentModalBook) return;
    modalNotesSaveBtn.disabled = true;
    try {
      const res = await fetch(`/api/books/${currentModalBook.id}/notes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: modalNotesEl.value }),
      });
      const data = await res.json();
      if (!res.ok) {
        showModalStatus(data.error || 'Could not save notes.', 'err');
        return;
      }
      currentModalBook = data.book;
      showModalStatus('Notes saved ✓', 'ok');
    } catch (err) {
      showModalStatus('Network error — is the server running?', 'err');
    } finally {
      modalNotesSaveBtn.disabled = false;
    }
  });

  modalGenreSaveBtn.addEventListener('click', async () => {
    if (!currentModalBook) return;
    modalGenreSaveBtn.disabled = true;
    try {
      const res = await fetch(`/api/books/${currentModalBook.id}/genre`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ genre: modalGenreInput.value, fiction_type: modalFictionType.value }),
      });
      const data = await res.json();
      if (!res.ok) {
        showModalStatus(data.error || 'Could not save genre.', 'err');
        return;
      }
      await refreshAfterChange(data.book);
      showModalStatus('Genre saved ✓', 'ok');
    } catch (err) {
      showModalStatus('Network error — is the server running?', 'err');
    } finally {
      modalGenreSaveBtn.disabled = false;
    }
  });

  // Save a synopsis the user wrote themselves.
  if (modalSynopsisSave) {
    modalSynopsisSave.addEventListener('click', async () => {
      if (!currentModalBook) return;
      const text = modalSynopsisInput.value.trim();
      if (!text) {
        showModalStatus('Write a synopsis first.', 'err');
        return;
      }
      modalSynopsisSave.disabled = true;
      try {
        const res = await fetch(`/api/books/${currentModalBook.id}/synopsis`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ description: text }),
        });
        const data = await res.json();
        if (!res.ok) {
          showModalStatus(data.error || 'Could not save the synopsis.', 'err');
          return;
        }
        await refreshAfterChange(data.book);
        showModalStatus('Synopsis saved ✓', 'ok');
      } catch (err) {
        showModalStatus('Network error — is the server running?', 'err');
      } finally {
        modalSynopsisSave.disabled = false;
      }
    });
  }

  // Show/hide the categories beyond the first ten.
  if (modalCategoriesEl) {
    modalCategoriesEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.category-more-btn');
      if (!btn) return;
      const overflow = modalCategoriesEl.querySelector('.category-overflow');
      if (!overflow) return;
      const nowOpen = overflow.hidden;
      overflow.hidden = !nowOpen;
      btn.setAttribute('aria-expanded', String(nowOpen));
      btn.textContent = nowOpen ? 'Show fewer' : `+${overflow.children.length} more`;
    });
  }

  // Reading level — both fields save together, and clearing them is a valid
  // edit (it wipes the stored values rather than being ignored).
  if (modalReadingLevelSave) {
    modalReadingLevelSave.addEventListener('click', async () => {
      if (!currentModalBook) return;
      modalReadingLevelSave.disabled = true;
      try {
        const res = await fetch(`/api/books/${currentModalBook.id}/reading-level`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lexile: modalLexileInput.value,
            grade_level: modalGradeInput.value,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          showModalStatus(data.error || 'Could not save the reading level.', 'err');
          return;
        }
        await refreshAfterChange(data.book);
        showModalStatus('Reading level saved ✓', 'ok');
      } catch (err) {
        showModalStatus('Network error — is the server running?', 'err');
      } finally {
        modalReadingLevelSave.disabled = false;
      }
    });
  }

  modalTagForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!currentModalBook) return;
    const tag = modalTagInput.value.trim();
    if (!tag) return;

    try {
      const res = await fetch(`/api/books/${currentModalBook.id}/tags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag }),
      });
      const data = await res.json();
      if (!res.ok) {
        showModalStatus(data.error || 'Could not add tag.', 'err');
        return;
      }
      modalTagInput.value = '';
      await refreshAfterChange(data.book);
    } catch (err) {
      showModalStatus('Network error — is the server running?', 'err');
    }
  });

  modalTagsEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('.tag-remove');
    if (!btn || !currentModalBook) return;
    try {
      const res = await fetch(`/api/books/${currentModalBook.id}/tags/${btn.dataset.tagId}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) {
        showModalStatus(data.error || 'Could not remove tag.', 'err');
        return;
      }
      await refreshAfterChange(data.book);
    } catch (err) {
      showModalStatus('Network error — is the server running?', 'err');
    }
  });

  modalShelvesEl.addEventListener('change', async (e) => {
    const checkbox = e.target.closest('input[type="checkbox"]');
    if (!checkbox || !currentModalBook) return;
    const shelfId = checkbox.dataset.shelfId;

    try {
      const res = checkbox.checked
        ? await fetch(`/api/books/${currentModalBook.id}/shelves`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ shelf_id: Number(shelfId) }),
          })
        : await fetch(`/api/books/${currentModalBook.id}/shelves/${shelfId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        showModalStatus(data.error || 'Could not update shelf.', 'err');
        checkbox.checked = !checkbox.checked;
        return;
      }
      await refreshAfterChange(data.book);
    } catch (err) {
      showModalStatus('Network error — is the server running?', 'err');
      checkbox.checked = !checkbox.checked;
    }
  });

  return { open, close };
}
