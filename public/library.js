// library.js — a single library's hub page (/library/:slug): four flat
// tabs — All Books, Bookshelves, Add a Book, Reading Stats — all scoped to
// whichever library is in the URL path (or "all" for the cross-library
// aggregate view, which hides Bookshelves + Add a Book since both need one
// concrete library). Depends on common.js + Chart.js (vendored) + book-ui.js
// (+ vendored html5-qrcode for the Add a Book camera scan).

const CURRENT_LIBRARY = decodeURIComponent(location.pathname.split('/')[2] || 'personal');

function LIBRARY_LABEL(lib) {
  if (lib === 'all') return 'All libraries';
  const found = librariesCache.find((l) => l.slug === lib);
  return found ? found.name : lib;
}
function LIBRARY_ICON(lib) {
  if (lib === 'all') return '📚';
  const found = librariesCache.find((l) => l.slug === lib);
  return found ? found.icon : '📚';
}

function applyLibraryChrome() {
  const isAll = CURRENT_LIBRARY === 'all';
  document.getElementById('lib-eyebrow').textContent = isAll ? 'Catalog' : LIBRARY_ICON(CURRENT_LIBRARY) + ' Catalog';
  document.getElementById('lib-title').textContent = isAll ? 'All your books' : `Your ${LIBRARY_LABEL(CURRENT_LIBRARY).toLowerCase()} library`;
  document.title = `${LIBRARY_LABEL(CURRENT_LIBRARY)} — My Shelves`;

  // Bookshelves and Add a Book both need exactly one concrete library, so
  // they only make sense once a specific library (not "All") is picked.
  document.querySelector('.hub-tab-btn[data-tab="shelves"]').style.display = isAll ? 'none' : '';
  document.querySelector('.hub-tab-btn[data-tab="add"]').style.display = isAll ? 'none' : '';
  document.getElementById('add-shelf-btn').style.display = isAll ? 'none' : '';
  if (isAll && currentTab() === 'shelves') history.replaceState(null, '', '#books');
  if (isAll && currentTab() === 'add') history.replaceState(null, '', '#books');
}

// ============================================================
// Flat tab bar: All Books / Bookshelves / Add a Book / Reading Stats
// ============================================================
const tabsNav = document.getElementById('lib-tabs');
const tabButtons = document.querySelectorAll('.hub-tab-btn[data-tab]');
const tabPanels = document.querySelectorAll('.hub-tab-panel[data-tab]');
let statsInitialized = false;
let addScannerInitialized = false;
// Assigned when the Add tab initialises; lets activateTab refresh the shelf
// dropdown on later visits without re-running the whole tab setup.
let refreshAddShelfOptions = null;

function currentTab() {
  const h = (location.hash || '').slice(1);
  return ['books', 'shelves', 'add', 'stats'].includes(h) ? h : 'books';
}

async function activateTab(name) {
  if (CURRENT_LIBRARY === 'all' && (name === 'shelves' || name === 'add')) name = 'books';

  tabButtons.forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === name));
  tabPanels.forEach((panel) => panel.classList.toggle('active', panel.dataset.tab === name));

  if (name === 'shelves') await renderShelvesOverview();
  if (name === 'add') {
    if (!addScannerInitialized) {
      addScannerInitialized = true;
      initAddTab();
    }
    // Re-focus the hardware-scanner input every time this tab becomes active
    // (not just the first time). A handheld scanner only "types" into whatever
    // element currently has focus, so without this, switching to this tab
    // never puts focus in the box — the user has to remember to click it
    // manually before every scan, and a scan performed before that click is
    // silently lost.
    document.getElementById('hardware-input')?.focus();
    // Shelves may have been created since this tab was last open.
    if (typeof refreshAddShelfOptions === 'function') await refreshAddShelfOptions();
  }
  if (name === 'stats' && !statsInitialized) {
    statsInitialized = true;
    loadStats();
    loadWrappedYears();
  }
}

tabsNav.addEventListener('click', (e) => {
  const btn = e.target.closest('.hub-tab-btn');
  if (!btn || btn.style.display === 'none') return;
  if (location.hash.slice(1) !== btn.dataset.tab) history.replaceState(null, '', `#${btn.dataset.tab}`);
  activateTab(btn.dataset.tab);
});

window.addEventListener('hashchange', () => activateTab(currentTab()));

// ============================================================
// ALL BOOKS tab
// ============================================================
const searchEl = document.getElementById('search');
const countEl = document.getElementById('count');
const gridEl = document.getElementById('grid');
const statusFilterEl = document.getElementById('status-filter');
const tagFilterEl = document.getElementById('tag-filter');
const genreFilterEl = document.getElementById('genre-filter');
const gradeFilterEl = document.getElementById('grade-filter');
const lexileMinEl = document.getElementById('lexile-min');
const lexileMaxEl = document.getElementById('lexile-max');
const sortSelectEl = document.getElementById('sort-select');

const shelfBarEl = document.getElementById('shelf-bar');
const addShelfBtn = document.getElementById('add-shelf-btn');
const addShelfBtn2 = document.getElementById('add-shelf-btn-2');
const newShelfForm = document.getElementById('new-shelf-form');
const newShelfNameInput = document.getElementById('new-shelf-name');

const shelvesOverviewEl = document.getElementById('shelves-overview');

let libraryBooksCache = [];
let shelfRowBooksById = {};
let libraryFilters = { status: '', shelfId: null, tag: '', genre: '', grade: '', lexileMin: '', lexileMax: '' };
let librarySort = 'added_desc';

const bookModal = initBookModal({
  library: () => CURRENT_LIBRARY,
  onChange: async () => {
    await Promise.all([loadBooks(searchEl.value), renderShelfBar()]);
    if (currentTab() === 'shelves') await renderShelvesOverview();
  },
});

function bookById(id) {
  return libraryBooksCache.find((b) => String(b.id) === String(id)) || shelfRowBooksById[id];
}

async function loadBooks(query = '') {
  const url = buildBooksUrl('/api/books', {
    q: query,
    status: libraryFilters.status,
    shelfId: libraryFilters.shelfId,
    tag: libraryFilters.tag,
    genre: libraryFilters.genre,
    library: CURRENT_LIBRARY,
    grade: libraryFilters.grade,
    lexileMin: libraryFilters.lexileMin,
    lexileMax: libraryFilters.lexileMax,
    sort: librarySort,
  });
  const res = await fetch(url);
  const books = await res.json();
  libraryBooksCache = books;

  if (window.Nooks) window.Nooks.clearSlots();
  renderGradeFilterOptions(books);
  countEl.textContent = `${books.length} book${books.length === 1 ? '' : 's'}`;
  renderBookList(gridEl, books, {
    emptyText: 'No books match these filters yet.',
    groupBy: groupSelect ? groupSelect.value : 'none',
    shelves: shelvesCache,
    ...nookOptions(),
  });
}

// Every filter lives behind the Refine pill, so the page keeps one control
// line no matter how many ways there are to narrow the shelf.
const refineBtn = document.getElementById('refine-btn');
const refinePanel = document.getElementById('refine-panel');
const refineClose = document.getElementById('refine-close');
const groupSelect = document.getElementById('group-select');

function toggleRefine(open) {
  const next = open === undefined ? refinePanel.hidden : open;
  refinePanel.hidden = !next;
  refineBtn.classList.toggle('on', next);
}
refineBtn.addEventListener('click', () => toggleRefine());
refineClose.addEventListener('click', () => toggleRefine(false));
groupSelect.addEventListener('change', () => loadBooks(searchEl ? searchEl.value : ''));

// The Spines / Cards switch. Changing it redraws every list on the page.
initViewSwitch(document.getElementById('view-switch'), () => {
  loadBooks(searchEl ? searchEl.value : '');
  renderShelvesOverview();
});

gridEl.addEventListener('click', async (e) => {
  // In Select mode the whole card is a target for ticking, so nothing else
  // on it should fire.
  if (selectMode) {
    const card = e.target.closest('.card, .book-spine');
    if (!card) return;
    const box = card.querySelector('.card-select-box');
    if (box && e.target !== box) box.checked = !box.checked;
    syncSelection();
    return;
  }

  const removeBtn = e.target.closest('.remove');
  if (removeBtn) {
    await confirmAndRemove(removeBtn.dataset.id);
    return;
  }

  const card = e.target.closest('.card, .book-spine');
  if (card) {
    const book = bookById(card.dataset.id);
    if (book) bookModal.open(book);
  }
});

// Removing a book always asks first. When several copies are owned, the user
// chooses between removing one copy and removing the title outright, since
// those are very different actions behind the same ✕.
async function confirmAndRemove(id) {
  const book = bookById(id);
  const title = (book && book.title) || 'this book';
  const copies = Number(book && book.copies) || 1;

  let scope = '';
  if (copies > 1) {
    const one = confirm(
      `"${title}" — you have ${copies} copies.\n\n` +
        `OK: remove ONE copy (leaving ${copies - 1}).\n` +
        `Cancel: choose whether to remove all ${copies}.`
    );
    if (one) {
      scope = '?scope=copy';
    } else {
      const all = confirm(`Remove "${title}" and all ${copies} copies from your library?`);
      if (!all) return;
    }
  } else if (!confirm(`Remove "${title}" from your library?`)) {
    return;
  }

  await fetch(`/api/books/${id}${scope}`, { method: 'DELETE' });
  await Promise.all([loadBooks(searchEl.value), renderShelfBar()]);
}

// ---------- Select mode ----------
// Lets books be filed onto a shelf straight from the grid, without opening
// each one's details.
let selectMode = false;
const selectModeBtn = document.getElementById('select-mode-btn');
const selectBar = document.getElementById('select-bar');
const selectBarCount = document.getElementById('select-bar-count');
const selectBarStatus = document.getElementById('select-bar-status');
const selectShelfEl = document.getElementById('select-shelf');

function selectedIds() {
  return [...gridEl.querySelectorAll('.card-select-box:checked')].map((b) => b.dataset.select);
}

function syncSelection() {
  const n = selectedIds().length;
  selectBarCount.textContent = `${n} selected`;
  document.getElementById('select-add-shelf').disabled = n === 0 || !selectShelfEl.value;
}

async function setSelectMode(on) {
  selectMode = on;
  document.body.classList.toggle('select-mode', on);
  selectBar.hidden = !on;
  selectModeBtn.textContent = on ? '✕ Cancel select' : '☑ Select';
  selectBarStatus.textContent = '';

  if (on) {
    await fetchShelves(CURRENT_LIBRARY);
    selectShelfEl.innerHTML =
      '<option value="">Choose a bookshelf…</option>' +
      shelvesCache.map((sh) => `<option value="${sh.id}">${escapeHtml(sh.name)}</option>`).join('');
  } else {
    gridEl.querySelectorAll('.card-select-box').forEach((b) => (b.checked = false));
  }
  syncSelection();
}

selectModeBtn.addEventListener('click', () => setSelectMode(!selectMode));
document.getElementById('select-cancel').addEventListener('click', () => setSelectMode(false));
selectShelfEl.addEventListener('change', syncSelection);

document.getElementById('select-all').addEventListener('click', () => {
  const boxes = [...gridEl.querySelectorAll('.card-select-box')];
  const allOn = boxes.every((b) => b.checked);
  boxes.forEach((b) => (b.checked = !allOn));
  syncSelection();
});

document.getElementById('select-add-shelf').addEventListener('click', async () => {
  const ids = selectedIds();
  const shelfId = selectShelfEl.value;
  if (!ids.length || !shelfId) return;

  const btn = document.getElementById('select-add-shelf');
  btn.disabled = true;
  selectBarStatus.textContent = `Filing ${ids.length} book${ids.length === 1 ? '' : 's'}…`;
  selectBarStatus.className = 'select-bar-status pending';

  try {
    // One request per book — the shelf endpoint is per-book, and these are
    // small batches done by hand.
    const results = await Promise.all(
      ids.map((id) =>
        fetch(`/api/books/${id}/shelves`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ shelf_id: Number(shelfId) }),
        }).then((r) => r.ok)
      )
    );
    const ok = results.filter(Boolean).length;
    const shelfName = selectShelfEl.options[selectShelfEl.selectedIndex].text;
    selectBarStatus.textContent = `Added ${ok} book${ok === 1 ? '' : 's'} to ${shelfName} ✓`;
    selectBarStatus.className = 'select-bar-status ok';
    showToast(`Added ${ok} book${ok === 1 ? '' : 's'} to ${shelfName}.`, 'ok', { duration: 4000 });
    await Promise.all([loadBooks(searchEl.value), renderShelfBar()]);
    gridEl.querySelectorAll('.card-select-box').forEach((b) => (b.checked = false));
    syncSelection();
  } catch (err) {
    selectBarStatus.textContent = 'Could not file those books.';
    selectBarStatus.className = 'select-bar-status err';
  } finally {
    btn.disabled = false;
  }
});

let searchDebounce;
searchEl.addEventListener('input', () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => loadBooks(searchEl.value), 250);
});

statusFilterEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  libraryFilters.status = btn.dataset.status;
  statusFilterEl.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
  loadBooks(searchEl.value);
});

tagFilterEl.addEventListener('change', () => {
  libraryFilters.tag = tagFilterEl.value;
  loadBooks(searchEl.value);
});

genreFilterEl.addEventListener('change', () => {
  libraryFilters.genre = genreFilterEl.value;
  loadBooks(searchEl.value);
});

gradeFilterEl.addEventListener('change', () => {
  libraryFilters.grade = gradeFilterEl.value;
  loadBooks(searchEl.value);
});

// Lexile bounds are debounced like the search box — typing "1000" shouldn't
// fire a request per digit.
let lexileDebounce;
function onLexileChange() {
  clearTimeout(lexileDebounce);
  lexileDebounce = setTimeout(() => {
    libraryFilters.lexileMin = lexileMinEl.value.trim();
    libraryFilters.lexileMax = lexileMaxEl.value.trim();
    loadBooks(searchEl.value);
  }, 350);
}
lexileMinEl.addEventListener('input', onLexileChange);
lexileMaxEl.addEventListener('input', onLexileChange);

sortSelectEl.addEventListener('change', () => {
  librarySort = sortSelectEl.value;
  loadBooks(searchEl.value);
});

// The grade dropdown lists the bands actually in use in this library, so it
// never offers a filter that comes back empty.
//
// Options ACCUMULATE rather than being rebuilt from each response: once a
// grade filter is active the results only contain that grade, so rebuilding
// from them would drop every other option and strand the user on their own
// filter with no way to switch. The first load is unfiltered, so it seeds the
// full set, and later loads only ever add newly-seen grades.
const knownGrades = new Set();

function renderGradeFilterOptions(books) {
  const before = knownGrades.size;
  books.forEach((b) => {
    const grade = (b.grade_level || '').trim();
    if (grade) knownGrades.add(grade);
  });
  if (knownGrades.size === before && gradeFilterEl.options.length > 1) return;

  const present = [...knownGrades].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  gradeFilterEl.innerHTML =
    '<option value="">All grade levels</option>' +
    present.map((g) => `<option value="${escapeHtml(g)}">Grade ${escapeHtml(g)}</option>`).join('');
  gradeFilterEl.value = libraryFilters.grade;
}

// ---------- Shelf bar (All Books tab) ----------
function shelfDotColor(index) {
  const n = (index % 6) + 1;
  return `var(--spine-${n})`;
}

async function renderShelfBar() {
  if (CURRENT_LIBRARY === 'all') {
    shelfBarEl.innerHTML = '';
    return;
  }
  await fetchShelves(CURRENT_LIBRARY);
  const allActive = !libraryFilters.shelfId;

  const allChip = `
    <button class="shelf-chip${allActive ? ' active' : ''}" data-shelf="" type="button">
      <span class="shelf-chip-icon">📚</span>
      <span class="shelf-chip-name">All Books</span>
    </button>
  `;
  const chips = shelvesCache
    .map((shelf, i) => {
      const active = libraryFilters.shelfId === shelf.id;
      return `
        <button class="shelf-chip${active ? ' active' : ''}" data-shelf="${shelf.id}" type="button">
          <span class="shelf-chip-dot" style="background:${shelfDotColor(i)}"></span>
          <span class="shelf-chip-name">${escapeHtml(shelf.name)}</span>
          <span class="shelf-chip-count">${shelf.book_count}</span>
          <span class="shelf-chip-delete" data-delete-shelf="${shelf.id}" title="Delete shelf">✕</span>
        </button>
      `;
    })
    .join('');

  shelfBarEl.innerHTML = allChip + chips;
}

shelfBarEl.addEventListener('click', async (e) => {
  const deleteBtn = e.target.closest('.shelf-chip-delete');
  if (deleteBtn) {
    e.stopPropagation();
    const shelfId = Number(deleteBtn.dataset.deleteShelf);
    await fetch(`/api/shelves/${shelfId}`, { method: 'DELETE' });
    if (libraryFilters.shelfId === shelfId) libraryFilters.shelfId = null;
    await Promise.all([renderShelfBar(), loadBooks(searchEl.value)]);
    return;
  }

  const chip = e.target.closest('.shelf-chip');
  if (!chip) return;
  libraryFilters.shelfId = chip.dataset.shelf ? Number(chip.dataset.shelf) : null;
  await renderShelfBar();
  loadBooks(searchEl.value);
});

// ---------- Export to Excel ----------
// Works for a single library and for the "All libraries" view — the server
// decides the scope from the ?library= parameter and streams back a real
// .xlsx file, so this just needs to trigger the download.
document.getElementById('export-xlsx-btn').addEventListener('click', () => {
  const label = CURRENT_LIBRARY === 'all' ? 'all your libraries' : LIBRARY_LABEL(CURRENT_LIBRARY);
  showToast(`Preparing your ${label} spreadsheet…`, 'info', { duration: 3500 });
  window.location.href = `/api/export.xlsx?library=${encodeURIComponent(CURRENT_LIBRARY)}`;
});

// ---------- New shelf popover (shared by both tabs' "+" buttons) ----------
function openNewShelfPopover() {
  newShelfForm.classList.add('active');
  newShelfNameInput.value = '';
  newShelfNameInput.focus();
}
function closeNewShelfPopover() {
  newShelfForm.classList.remove('active');
}
addShelfBtn.addEventListener('click', () => {
  newShelfForm.classList.contains('active') ? closeNewShelfPopover() : openNewShelfPopover();
});
addShelfBtn2 && addShelfBtn2.addEventListener('click', () => {
  history.replaceState(null, '', '#books');
  activateTab('books');
  openNewShelfPopover();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeNewShelfPopover();
});

newShelfForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = newShelfNameInput.value.trim();
  if (!name || CURRENT_LIBRARY === 'all') return;
  await createShelf(name, CURRENT_LIBRARY);
  closeNewShelfPopover();
  await renderShelfBar();
  if (currentTab() === 'shelves') await renderShelvesOverview();
});

// ---------- Bookshelves tab ----------
const SHELF_ROW_LIMIT = 10;
let pendingShelfRows = [];

async function renderShelvesOverview() {
  if (CURRENT_LIBRARY === 'all') {
    shelvesOverviewEl.innerHTML = `<div class="empty">Pick a specific library above to see its bookshelves.</div>`;
    return;
  }
  await fetchShelves(CURRENT_LIBRARY);

  if (!shelvesCache.length) {
    shelvesOverviewEl.innerHTML = `<div class="empty">No bookshelves yet — create one below to start organizing your library.</div>`;
    return;
  }

  pendingShelfRows = [];
  const rowsHtml = await Promise.all(
    shelvesCache.map(async (shelf, i) => {
      const res = await fetch(buildBooksUrl('/api/books', { shelfId: shelf.id, library: CURRENT_LIBRARY }));
      const books = await res.json();
      books.forEach((b) => (shelfRowBooksById[b.id] = b));

      const shown = books.slice(0, SHELF_ROW_LIMIT);
      const spines = bookView() === 'spines';
      const booksHtml = shown.length
        ? (spines ? '' : shown.map(shelfRowBookCard).join(''))
        : `<div class="shelf-row-empty">No books on this shelf yet.</div>`;
      const shelfBooksFor = spines && shown.length ? shown : null;
      if (shelfBooksFor) pendingShelfRows.push({ id: shelf.id, books: shelfBooksFor });

      return `
        <div class="shelf-row">
          <div class="shelf-row-header">
            <span class="shelf-row-dot" style="background:${shelfDotColor(i)}"></span>
            <h3>${escapeHtml(shelf.name)}</h3>
            <span class="shelf-row-count">${shelf.book_count} book${shelf.book_count === 1 ? '' : 's'}</span>
            <a class="shelf-row-view-all" href="/shelf/${shelf.id}?lib=${encodeURIComponent(CURRENT_LIBRARY)}">View all →</a>
            <button class="shelf-row-delete" data-delete-shelf="${shelf.id}" type="button" title="Delete shelf">Delete</button>
          </div>
          <div class="shelf-row-books" data-shelf-row="${shelf.id}">${booksHtml}</div>
        </div>
      `;
    })
  );

  shelvesOverviewEl.innerHTML = rowsHtml.join('');

  // The spine view has to be drawn into live nodes, so it happens after the
  // rows are in the document rather than as part of the HTML string above.
  pendingShelfRows.forEach(({ id, books }) => {
    const host = shelvesOverviewEl.querySelector(`[data-shelf-row="${id}"]`);
    if (host) renderBookList(host, books, { emptyText: 'No books on this shelf yet.' });
  });
  pendingShelfRows = [];
}

shelvesOverviewEl.addEventListener('click', async (e) => {
  const deleteBtn = e.target.closest('.shelf-row-delete');
  if (deleteBtn) {
    const shelfId = Number(deleteBtn.dataset.deleteShelf);
    await fetch(`/api/shelves/${shelfId}`, { method: 'DELETE' });
    await Promise.all([renderShelvesOverview(), renderShelfBar()]);
    return;
  }

  const bookEl = e.target.closest('.shelf-row-book, .book-spine');
  if (bookEl) {
    const book = shelfRowBooksById[bookEl.dataset.id];
    if (book) bookModal.open(book);
  }
});

// ============================================================
// ADD A BOOK tab — same scan/manual-add flow as the old standalone Add a
// Book page, minus the library picker: the library is already fixed by
// which hub page you're on, so scanning here just adds straight to it.
//
// Two scanning modes share the same scan box and camera:
//   single — every scan is looked up and saved immediately (the original
//            behavior, still the default).
//   batch  — every scan is looked up but NOT saved; it's staged in the
//            staging panel below so a whole stack can be reviewed, levelled
//            committed in one go with "Add all".
// ============================================================
function initAddTab() {
  const hardwareInput = document.getElementById('hardware-input');
  const addStatusEl = document.getElementById('add-status');
  const cameraToggle = document.getElementById('camera-toggle');
  const cameraWrap = document.getElementById('camera-wrap');
  const manualForm = document.getElementById('manual-form');

  const shelfSelect = document.getElementById('add-shelf-select');
  const lexileInput = document.getElementById('add-lexile');
  const gradeInput = document.getElementById('add-grade');

  const modeSwitch = document.getElementById('scan-mode');
  const modeHint = document.getElementById('scan-mode-hint');
  const batchPanel = document.getElementById('batch-panel');
  const batchList = document.getElementById('batch-list');
  const batchSubtitle = document.getElementById('batch-panel-subtitle');
  const batchStatusEl = document.getElementById('batch-panel-status');
  const addAllBtn = document.getElementById('batch-add-all');
  const clearBtn = document.getElementById('batch-clear');

  let scanMode = 'single';
  let batch = []; // staged books, in scan order — nothing here is saved yet
  let committing = false;

  document.getElementById('add-context-hint').textContent =
    `Adding to your ${LIBRARY_LABEL(CURRENT_LIBRARY).toLowerCase()} library — scan a barcode or add one by hand below.`;

  function showAddStatus(message, type = 'pending') {
    addStatusEl.textContent = message;
    addStatusEl.className = type;
  }

  // Shelf + reading level chosen above the form, applied to whatever is being
  // added. Every field is optional: an unset one is simply omitted, so a book
  // added with nothing chosen behaves exactly as it did before these existed.
  // Just the reading-level half of the add options, for per-book merging.
  function readingLevelOverrides() {
    const overrides = {};
    if (lexileInput.value.trim()) overrides.lexile = lexileInput.value.trim();
    if (gradeInput.value.trim()) overrides.grade_level = gradeInput.value.trim();
    return overrides;
  }

  function addOptions() {
    const options = {};
    if (shelfSelect.value) options.shelf_id = Number(shelfSelect.value);
    if (lexileInput.value.trim()) options.lexile = lexileInput.value.trim();
    if (gradeInput.value.trim()) options.grade_level = gradeInput.value.trim();
    return options;
  }

  // Keep the shelf dropdown in step with the library's shelves, including any
  // created since the tab was last opened.
  refreshAddShelfOptions = async function () {
    await fetchShelves(CURRENT_LIBRARY);
    const chosen = shelfSelect.value;
    shelfSelect.innerHTML =
      '<option value="">No bookshelf</option>' +
      shelvesCache.map((sh) => `<option value="${sh.id}">${escapeHtml(sh.name)}</option>`).join('');
    // Restore the previous pick when that shelf still exists.
    if (chosen && shelvesCache.some((sh) => String(sh.id) === String(chosen))) {
      shelfSelect.value = chosen;
    }
  };

  refreshAddShelfOptions();

  function showTrayStatus(message, type = 'pending') {
    batchStatusEl.textContent = message;
    batchStatusEl.className = 'batch-panel-status ' + type;
  }

  // Keep the scan box focused after anything that might have stolen focus —
  // a handheld scanner only "types" into the focused element, so losing it
  // mid-batch silently drops scans.
  function refocusScanner() {
    if (document.activeElement !== hardwareInput) hardwareInput.focus();
  }

  // ---------- Batch staging panel ----------
  // Each staged row carries its OWN Lexile and grade-level inputs, so a stack
  // of mixed books can be levelled individually before any of them are saved.
  // The fields above the scan box act as defaults for newly scanned books.
  function renderBatchTray() {
    if (scanMode !== 'batch' || batch.length === 0) {
      batchPanel.hidden = true;
      return;
    }
    batchPanel.hidden = false;

    batchSubtitle.textContent = `${batch.length} book${batch.length === 1 ? '' : 's'} staged — nothing saved yet`;
    addAllBtn.textContent = `Add all (${batch.length})`;
    addAllBtn.disabled = committing;
    clearBtn.disabled = committing;

    batchList.innerHTML = batch
      .map(
        (b, i) => `
        <div class="batch-row" data-index="${i}">
          <div class="batch-row-cover">${
            b.cover_url
              ? `<img src="${escapeHtml(b.cover_url)}" alt="" loading="lazy" />`
              : '<span class="batch-row-cover-blank">📕</span>'
          }</div>
          <div class="batch-row-info">
            <div class="batch-row-title">${escapeHtml(b.title || 'Untitled')}</div>
            <div class="batch-row-meta">${escapeHtml(b.authors || 'Unknown author')}</div>
            <div class="batch-row-isbn">ISBN ${escapeHtml(b.isbn)}${
              b.page_count ? ` · ${b.page_count} pages` : ''
            }</div>
          </div>
          <div class="batch-row-levels">
            <label class="batch-row-field">
              <span>Lexile</span>
              <input type="text" data-field="lexile" data-index="${i}"
                     value="${escapeHtml(b.lexile || '')}" placeholder="740L" maxlength="40" />
            </label>
            <label class="batch-row-field">
              <span>Grade</span>
              <input type="text" data-field="grade_level" data-index="${i}"
                     value="${escapeHtml(b.grade_level || '')}" placeholder="4-6" maxlength="40" />
            </label>
          </div>
          <button class="batch-row-remove" data-remove="${i}" type="button" title="Remove from batch">✕</button>
        </div>
      `
      )
      .join('');
  }

  // Typing in a row's Lexile/grade box updates just that staged book. Kept as
  // a delegated listener so it survives each re-render of the list.
  batchList.addEventListener('input', (e) => {
    const input = e.target.closest('input[data-field]');
    if (!input) return;
    const entry = batch[Number(input.dataset.index)];
    if (entry) entry[input.dataset.field] = input.value;
  });

  // Look up a scanned ISBN and stage it (batch mode) — never saves.
  async function stageIsbn(isbn) {
    if (batch.some((b) => b.isbn === isbn)) {
      showAddStatus(`Already staged in this batch: ${isbn}`, 'pending');
      refocusScanner();
      return;
    }

    showAddStatus(`Looking up ${isbn}…`, 'pending');
    try {
      const res = await fetch('/api/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isbn }),
      });
      const data = await res.json();

      if (!res.ok) {
        // 404 means neither Google Books nor Open Library recognises the
        // barcode — worth a popup, because in a batch you're looking at the
        // stack of books rather than at the status line.
        if (res.status === 404) {
          showToast(
            `We couldn't find any book with ISBN ${isbn}. It wasn't added — you can still add it by hand from the "Add a book manually" section.`,
            'err',
            { title: "That book doesn't exist in our lookup", duration: 9000 }
          );
        }
        showAddStatus(data.error || 'Something went wrong.', 'err');
        refocusScanner();
        return;
      }

      if (data.duplicate) {
        showAddStatus(`Already in your library: "${data.book.title}" — skipped`, 'pending');
        refocusScanner();
        return;
      }

      // Seed the row from the form's defaults, falling back to whatever the
      // lookup suggested; either can then be edited per row.
      const defaults = readingLevelOverrides();
      batch.push({
        isbn: data.isbn,
        ...data.meta,
        lexile: defaults.lexile || data.meta.lexile || '',
        grade_level: defaults.grade_level || data.meta.grade_level || '',
      });
      showAddStatus(`Staged "${data.meta.title}" — ${batch.length} in batch`, 'ok');
      renderBatchTray();
    } catch (err) {
      showAddStatus('Network error — is the server running?', 'err');
      console.error(err);
    }
    refocusScanner();
  }

  // Commit the whole staged batch in one request.
  async function commitBatch() {
    if (!batch.length || committing) return;
    committing = true;
    renderBatchTray();
    showTrayStatus(`Adding ${batch.length} book${batch.length === 1 ? '' : 's'}…`, 'pending');

    try {
      const res = await fetch('/api/scan/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // Each row already carries its own reading level (seeded from the
          // form defaults, then edited per book), so send them untouched.
          books: batch,
          library: CURRENT_LIBRARY,
          shelf_id: addOptions().shelf_id,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        showTrayStatus(data.error || 'Could not add this batch.', 'err');
        committing = false;
        renderBatchTray();
        return;
      }

      const bits = [`Added ${data.added}`];
      if (data.duplicates) bits.push(`${data.duplicates} already in your library`);
      if (data.failed) bits.push(`${data.failed} failed`);

      batch = [];
      committing = false;
      renderBatchTray();
      showAddStatus(bits.join(' · ') + ' ✓', 'ok');
      await Promise.all([loadBooks(searchEl.value), renderShelfBar()]);
      refocusScanner();
    } catch (err) {
      showTrayStatus('Network error — is the server running?', 'err');
      committing = false;
      renderBatchTray();
      console.error(err);
    }
  }

  // Nothing staged is ever thrown away without asking first — losing a stack
  // of scans to a stray click is the one un-undoable thing here.
  function confirmDiscard(action) {
    if (!batch.length) return true;
    return confirm(
      `You still have ${batch.length} book${batch.length === 1 ? '' : 's'} staged in this batch that ` +
        `${batch.length === 1 ? "hasn't" : "haven't"} been added to your library yet.\n\n${action}`
    );
  }

  function discardBatch() {
    batch = [];
    showTrayStatus('', 'pending');
    renderBatchTray();
  }

  function setScanMode(mode) {
    scanMode = mode;
    modeSwitch
      .querySelectorAll('.seg-btn[data-mode]')
      .forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    modeHint.textContent =
      mode === 'batch'
        ? 'Scan a whole stack — each book is staged in a list, then "Add all" saves them together.'
        : 'Each scan is looked up and added to your library right away.';
  }

  batchList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove]');
    if (!btn || committing) return;
    batch.splice(Number(btn.dataset.remove), 1);
    renderBatchTray();
    refocusScanner();
  });

  addAllBtn.addEventListener('click', commitBatch);

  // "Clear" empties the staged list but stays in batch mode, ready for the
  // next stack. "✕" leaves batch mode altogether.
  clearBtn.addEventListener('click', () => {
    if (committing) return;
    if (!confirmDiscard('Clear the list and start this batch over?')) return;
    discardBatch();
    refocusScanner();
  });

  // ---------- Single vs batch mode ----------
  modeSwitch.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn[data-mode]');
    if (!btn || btn.dataset.mode === scanMode || committing) return;

    // Switching back to one-at-a-time clears the staging panel, so check first.
    if (scanMode === 'batch' && !confirmDiscard('Switching to one at a time will discard them. Continue?')) {
      return;
    }

    discardBatch();
    setScanMode(btn.dataset.mode);
    renderBatchTray();
    showAddStatus('', 'pending');
    refocusScanner();
  });

  // Both scanning inputs (hardware scanner and camera) funnel through here,
  // and the current mode decides whether it saves now or stages for later.
  async function submitIsbn(rawIsbn) {
    const isbn = rawIsbn.trim();
    if (!isbn) return;

    if (scanMode === 'batch') {
      await stageIsbn(isbn);
      return;
    }

    showAddStatus(`Looking up ${isbn}…`, 'pending');
    try {
      const res = await fetch('/api/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isbn, library: CURRENT_LIBRARY, ...addOptions() }),
      });
      const data = await res.json();

      if (!res.ok) {
        if (res.status === 404) {
          showToast(
            `We couldn't find any book with ISBN ${isbn}. Nothing was added — you can still add it by hand from the "Add a book manually" section below.`,
            'err',
            { title: "That book doesn't exist in our lookup", duration: 9000 }
          );
        }
        showAddStatus(data.error || 'Something went wrong.', 'err');
        return;
      }

      if (data.duplicate) {
        showAddStatus(`Already in this library: "${data.book.title}"`, 'pending');
        showToast(`"${data.book.title}" is already in this library.`, 'info', { duration: 5000 });
      } else {
        showAddStatus(`Added "${data.book.title}" ✓`, 'ok');
        showToast(`Added "${data.book.title}".`, 'ok', { duration: 4000 });
        await Promise.all([loadBooks(searchEl.value), renderShelfBar()]);
      }
    } catch (err) {
      showAddStatus('Network error — is the server running?', 'err');
      console.error(err);
    }
  }

  initBarcodeScanner({
    hardwareInput,
    cameraToggle,
    cameraWrap,
    readerId: 'reader',
    onDecode: submitIsbn,
    onStatus: showAddStatus,
    focusOnLoad: false,
  });

  manualForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(manualForm);
    const payload = Object.fromEntries(fd.entries());
    payload.library = CURRENT_LIBRARY;
    Object.assign(payload, addOptions());

    showAddStatus('Adding book…', 'pending');
    try {
      const res = await fetch('/api/books', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        showAddStatus(data.error || 'Could not add book.', 'err');
        return;
      }
      showAddStatus(data.duplicate ? 'Already in this library.' : `Added "${data.book.title}" ✓`, 'ok');
      manualForm.reset();
      await Promise.all([loadBooks(searchEl.value), renderShelfBar()]);
    } catch (err) {
      showAddStatus('Network error — is the server running?', 'err');
      console.error(err);
    }
  });
}

// ============================================================
// READING STATS tab
// ============================================================

// ---------- Theme-aware chart colors — re-read from CSS variables on every
// (re)draw so switching themes repaints charts without extra plumbing. ----------
function chartColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name, fallback) => {
    const val = cs.getPropertyValue(name);
    return val && val.trim() ? val.trim() : fallback;
  };
  return {
    green: v('--chart-green', '#1f7d4f'),
    gold: v('--chart-gold', '#a8720a'),
    blue: v('--chart-blue', '#2f6fb8'),
    maroon: v('--chart-maroon', '#a8394a'),
    paceRamp: [v('--chart-pace-1', '#88add6'), v('--chart-pace-2', '#4d7cb3'), v('--chart-pace-3', '#1a4066')],
    pageRamp: [v('--chart-page-1', '#cba669'), v('--chart-page-2', '#a87c2e'), v('--chart-page-3', '#704a08')],
    ink: v('--chart-ink', '#2c2114'),
    muted: v('--chart-muted', '#6f6047'),
    grid: v('--chart-grid', '#e3d6b4'),
    axis: v('--chart-axis', '#c3ac7c'),
    tooltipBg: v('--chart-tooltip-bg', '#fffdf7'),
    emphasis: v('--chart-emphasis', 'rgba(111, 96, 71, 0.28)'),
  };
}

let C = chartColors();

function refreshChartTheme() {
  C = chartColors();
  Chart.defaults.font.family = '"Lora", Georgia, serif';
  Chart.defaults.color = C.muted;
  Chart.defaults.borderColor = C.grid;
}
refreshChartTheme();

function baseScales(extra = {}) {
  return {
    x: {
      grid: { display: false },
      border: { color: C.axis },
      ticks: { color: C.muted, font: { size: 11 } },
    },
    y: {
      beginAtZero: true,
      grid: { color: C.grid },
      border: { display: false },
      ticks: { color: C.muted, font: { size: 11 }, precision: 0 },
    },
    ...extra,
  };
}

function tooltipTheme() {
  return {
    backgroundColor: C.tooltipBg,
    titleColor: C.ink,
    bodyColor: C.ink,
    borderColor: C.axis,
    borderWidth: 1,
    titleFont: { family: '"Playfair Display", Georgia, serif', weight: '700' },
    bodyFont: { family: '"Lora", Georgia, serif' },
    padding: 10,
    cornerRadius: 6,
    displayColors: false,
  };
}

function legendTheme(extra = {}) {
  return {
    display: true,
    position: 'bottom',
    labels: { color: C.muted, font: { family: '"Lora", Georgia, serif', size: 11 }, boxWidth: 13, boxHeight: 13, padding: 12, ...extra },
  };
}

function drawBarChart(canvasId, labels, data, color, { horizontal = false, note = null } = {}) {
  const el = document.getElementById(canvasId);
  if (!el) return null;
  if (el._chart) el._chart.destroy();
  el._chart = new Chart(el, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          data,
          backgroundColor: color,
          borderRadius: 4,
          maxBarThickness: 46,
        },
      ],
    },
    options: {
      indexAxis: horizontal ? 'y' : 'x',
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: tooltipTheme() },
      scales: horizontal
        ? baseScales({
            x: { beginAtZero: true, grid: { color: C.grid }, border: { display: false }, ticks: { color: C.muted, precision: 0 } },
            y: { grid: { display: false }, border: { color: C.axis }, ticks: { color: C.muted } },
          })
        : baseScales(),
    },
  });
  return el._chart;
}

function drawPieChart(canvasId, labels, data, colors) {
  const el = document.getElementById(canvasId);
  if (!el) return null;
  if (el._chart) el._chart.destroy();
  el._chart = new Chart(el, {
    type: 'pie',
    data: { labels, datasets: [{ data, backgroundColor: colors, borderColor: C.tooltipBg, borderWidth: 2 }] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: legendTheme(), tooltip: tooltipTheme() },
    },
  });
  return el._chart;
}

function drawEmphasisChart(canvasId, labels, data, highlightIndex, color) {
  const el = document.getElementById(canvasId);
  if (!el) return null;
  if (el._chart) el._chart.destroy();
  const colors = labels.map((_, i) => (i === highlightIndex ? color : C.emphasis));
  el._chart = new Chart(el, {
    type: 'bar',
    data: { labels, datasets: [{ data, backgroundColor: colors, borderRadius: 4, maxBarThickness: 46 }] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: tooltipTheme() },
      scales: baseScales(),
    },
  });
  return el._chart;
}

function linearTrend(values) {
  const n = values.length;
  if (n < 2) return values.slice();
  const xMean = (n - 1) / 2;
  const yMean = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - xMean) * (values[i] - yMean);
    den += (i - xMean) * (i - xMean);
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = yMean - slope * xMean;
  return values.map((_, i) => Math.max(0, slope * i + intercept));
}

function monthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, (m || 1) - 1, 1));
  return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function drawLineTrendChart(canvasId, monthKeys, data, color) {
  const el = document.getElementById(canvasId);
  if (!el) return null;
  if (el._chart) el._chart.destroy();
  const trend = linearTrend(data);
  el._chart = new Chart(el, {
    type: 'line',
    data: {
      labels: monthKeys.map(monthLabel),
      datasets: [
        {
          label: 'Actual',
          data,
          borderColor: color,
          backgroundColor: color,
          pointRadius: 3,
          pointHoverRadius: 5,
          borderWidth: 2,
          tension: 0.25,
          fill: false,
        },
        {
          label: 'Trend',
          data: trend,
          borderColor: C.muted,
          borderWidth: 2,
          borderDash: [6, 4],
          pointRadius: 0,
          tension: 0,
          fill: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: legendTheme({ boxWidth: 18, boxHeight: 2 }), tooltip: tooltipTheme() },
      scales: baseScales(),
    },
  });
  return el._chart;
}

function statTile(value, label) {
  return `<div class="stat-tile"><div class="stat-tile-value">${value}</div><div class="stat-tile-label">${label}</div></div>`;
}

const fromEl = document.getElementById('stats-from');
const toEl = document.getElementById('stats-to');
const clearRangeBtn = document.getElementById('stats-clear-range');
const kpiRowEl = document.getElementById('stats-kpi-row');
const emptyEl = document.getElementById('stats-empty');
const chartsEl = document.getElementById('stats-charts');

let lastStatsData = null;

async function loadStats() {
  const params = new URLSearchParams();
  if (fromEl.value) params.set('from', fromEl.value);
  if (toEl.value) params.set('to', toEl.value);
  params.set('library', CURRENT_LIBRARY);
  const res = await fetch(`/api/stats?${params.toString()}`);
  const data = await res.json();
  lastStatsData = data;
  renderStats(data);
}

function renderStats(data) {
  refreshChartTheme();

  const hasData = data.totals.booksRead > 0;
  emptyEl.style.display = hasData ? 'none' : '';
  chartsEl.style.display = hasData || data.totals.ratedCount > 0 ? '' : 'none';

  const avgPace = (() => {
    const p = data.pace;
    const total = p.slow + p.moderate + p.fast;
    if (!total) return '—';
    if (p.fast >= p.moderate && p.fast >= p.slow) return 'Fast';
    if (p.moderate >= p.slow) return 'Moderate';
    return 'Slow';
  })();

  kpiRowEl.innerHTML = [
    statTile(data.totals.booksRead, 'Books read'),
    statTile(data.totals.pagesRead.toLocaleString(), 'Pages read'),
    statTile(avgPace, 'Typical pace'),
    statTile(data.totals.avgRating ? data.totals.avgRating.toFixed(1) + ' ★' : '—', `Avg rating (${data.totals.ratedCount} rated)`),
  ].join('');

  if (!hasData && data.totals.ratedCount === 0) return;

  drawBarChart('chart-books-by-tag', data.byTag.map((t) => t.tag), data.byTag.map((t) => t.books), C.green);
  drawBarChart('chart-pages-by-tag', data.byTag.map((t) => t.tag), data.byTag.map((t) => t.pages), C.gold);
  document.getElementById('note-by-tag').textContent = data.byTagDropped
    ? `+${data.byTagDropped} more tag${data.byTagDropped === 1 ? '' : 's'} not shown (top 12 by book count).`
    : '';

  drawPieChart('chart-pace', ['Slow', 'Moderate', 'Fast'], [data.pace.slow, data.pace.moderate, data.pace.fast], C.paceRamp);
  drawPieChart(
    'chart-page-length',
    ['Under 300', '300–499', '500+'],
    [data.pageLength.under300, data.pageLength['300to499'], data.pageLength['500plus']],
    C.pageRamp
  );

  drawPieChart('chart-fiction', ['Fiction', 'Nonfiction'], [data.fictionType.Fiction, data.fictionType.Nonfiction], [C.maroon, C.blue]);

  const avgRatingTile = document.getElementById('avg-rating-tile');
  avgRatingTile.innerHTML = data.totals.avgRating
    ? `<span class="avg-rating-value">${data.totals.avgRating.toFixed(1)} ★</span><span class="avg-rating-caption">average across ${data.totals.ratedCount} rated book${data.totals.ratedCount === 1 ? '' : 's'}</span>`
    : `<span class="avg-rating-caption">No ratings yet — rate a book from its detail card.</span>`;
  drawBarChart('chart-ratings', ['1★', '2★', '3★', '4★', '5★'], data.ratingDistribution.map((r) => r.count), C.gold);

  drawBarChart('chart-genre', data.byGenre.map((g) => g.genre), data.byGenre.map((g) => g.count), C.green);
  document.getElementById('note-genre').textContent = data.byGenre.length
    ? ''
    : 'No genres classified yet — genres auto-fill when you scan a book, or you can set one from its detail card.';

  drawBarChart('chart-tags-read', data.byTag.map((t) => t.tag), data.byTag.map((t) => t.books), C.green);

  drawBarChart('chart-authors', data.topAuthors.map((a) => a.author), data.topAuthors.map((a) => a.count), C.green, { horizontal: true });
  document.getElementById('note-authors').textContent = data.topAuthorsDropped
    ? `+${data.topAuthorsDropped} more author${data.topAuthorsDropped === 1 ? '' : 's'} not shown (top 10).`
    : '';

  drawLineTrendChart('chart-months-books', data.overTime.map((m) => m.month), data.overTime.map((m) => m.books), C.green);
  drawLineTrendChart('chart-months-pages', data.overTime.map((m) => m.month), data.overTime.map((m) => m.pages), C.gold);
}

fromEl.addEventListener('change', loadStats);
toEl.addEventListener('change', loadStats);
clearRangeBtn.addEventListener('click', () => {
  fromEl.value = '';
  toEl.value = '';
  loadStats();
});

// ---------- Wrapped ----------
const yearPickerEl = document.getElementById('wrapped-year-picker');
const wrappedEmptyEl = document.getElementById('wrapped-empty');
const wrappedContentEl = document.getElementById('wrapped-content');
const wrappedStatsGridEl = document.getElementById('wrapped-stats-grid');

let wrappedYears = [];
let selectedYear = null;
let lastWrappedData = null;

async function loadWrappedYears() {
  const res = await fetch(`/api/stats/years?library=${encodeURIComponent(CURRENT_LIBRARY)}`);
  wrappedYears = await res.json();

  if (!wrappedYears.length) {
    wrappedEmptyEl.style.display = '';
    wrappedContentEl.style.display = 'none';
    yearPickerEl.innerHTML = '';
    return;
  }
  wrappedEmptyEl.style.display = 'none';
  wrappedContentEl.style.display = '';
  selectedYear = wrappedYears[0];
  renderYearPicker();
  await loadWrapped(selectedYear);
}

function renderYearPicker() {
  yearPickerEl.innerHTML = wrappedYears
    .map((y) => `<button class="wrapped-year-btn${y === selectedYear ? ' active' : ''}" data-year="${y}" type="button">${y}</button>`)
    .join('');
}

yearPickerEl.addEventListener('click', async (e) => {
  const btn = e.target.closest('.wrapped-year-btn');
  if (!btn) return;
  selectedYear = Number(btn.dataset.year);
  renderYearPicker();
  await loadWrapped(selectedYear);
});

async function loadWrapped(year) {
  const res = await fetch(`/api/stats/wrapped?year=${year}&library=${encodeURIComponent(CURRENT_LIBRARY)}`);
  const data = await res.json();
  lastWrappedData = data;
  renderWrapped(data);
}

function wrappedStat(value, label) {
  return `<div class="wrapped-stat"><div class="wrapped-stat-value">${value}</div><div class="wrapped-stat-label">${label}</div></div>`;
}

function renderWrapped(data) {
  refreshChartTheme();

  wrappedStatsGridEl.innerHTML = [
    wrappedStat(data.totals.booksRead, 'Books finished'),
    wrappedStat(data.totals.pagesRead.toLocaleString(), 'Pages turned'),
    wrappedStat(data.topGenre ? escapeHtml(data.topGenre.genre) : '—', 'Top genre'),
    wrappedStat(data.topAuthor ? escapeHtml(data.topAuthor.author) : '—', 'Most-read author'),
    wrappedStat(data.fastestBook ? `${data.fastestBook.pace} pg/day` : '—', data.fastestBook ? `Fastest read: ${escapeHtml(data.fastestBook.title)}` : 'Fastest read'),
    wrappedStat(data.longestBook ? `${data.longestBook.page_count} pages` : '—', data.longestBook ? `Longest book: ${escapeHtml(data.longestBook.title)}` : 'Longest book'),
  ].join('');

  const years = data.allYears.map((y) => y.year);
  const idx = years.indexOf(data.year);
  drawEmphasisChart('chart-wrapped-books', years, data.allYears.map((y) => y.books), idx, C.green);
  drawEmphasisChart('chart-wrapped-pages', years, data.allYears.map((y) => y.pages), idx, C.gold);
}

// Re-theme already-drawn charts (without a network round-trip) when the
// theme switcher changes themes.
window.__onThemeChange = function () {
  if (lastStatsData) renderStats(lastStatsData);
  if (lastWrappedData) renderWrapped(lastWrappedData);
};

// ============================================================
// Init
// ============================================================
// Arriving as /library/<slug>?book=<id> — from the Home page's "do I already
// have this book?" search — means: open straight to that book's details.
async function openDeepLinkedBook() {
  const wanted = new URLSearchParams(location.search).get('book');
  if (!wanted) return;

  let book = bookById(wanted);
  if (!book) {
    // Not in the currently-loaded page of results (a filter or search may be
    // narrowing them), so fetch the whole library and look again.
    try {
      const res = await fetch(`/api/books?library=${encodeURIComponent(CURRENT_LIBRARY)}`);
      if (res.ok) {
        const all = await res.json();
        book = (Array.isArray(all) ? all : all.books || []).find((b) => String(b.id) === String(wanted));
      }
    } catch (err) {
      console.error(err);
    }
  }

  if (book) {
    bookModal.open(book);
  } else {
    showToast("That book isn't in this library any more.", 'err', { duration: 6000 });
  }

  // Drop the parameter so a refresh doesn't keep re-opening the modal.
  const url = new URL(location.href);
  url.searchParams.delete('book');
  history.replaceState(null, '', url);
}

(async function init() {
  await fetchLibraries();
  applyLibraryChrome();
  await loadNooks();
  await Promise.all([renderShelfBar(), fetchTags(CURRENT_LIBRARY), fetchGenres(CURRENT_LIBRARY), loadBooks()]);
  await activateTab(currentTab());
  await openDeepLinkedBook();
})();

/* ---------------- Book nooks ----------------
   A nook is furniture standing in the run of books. It is pinned to a place
   in the *book order*, not to a board and a slot, because the boards are
   drawn rather than stored — how many there are changes with the width of
   the window. So a nook keeps its place across a resize, and it is hidden
   whenever the list has been filtered, searched, sorted away from the
   default or grouped, since "twelfth from the front" stops meaning anything
   once half the books are missing. Clear the filter and it comes back. */

let nookPlacements = [];
let nookModels = [];
let nooksEditing = false;

function nooksMeaningful() {
  return (
    !searchEl.value.trim() &&
    librarySort === 'added_desc' &&
    (!groupSelect || groupSelect.value === 'none') &&
    !libraryFilters.status && !libraryFilters.shelfId && !libraryFilters.tag &&
    !libraryFilters.genre && !libraryFilters.grade &&
    !libraryFilters.lexileMin && !libraryFilters.lexileMax
  );
}

async function loadNooks() {
  if (!window.Nooks) return;
  try {
    const res = await fetch(`/api/nooks?library=${encodeURIComponent(CURRENT_LIBRARY)}`);
    if (!res.ok) return;
    const data = await res.json();
    nookModels = data.models || [];
    nookPlacements = data.placements || [];
    renderNookDrawer();
  } catch (err) { /* the shelf is fine without them */ }
}

function nookOptions() {
  if (!window.Nooks || !nooksMeaningful() || !nookPlacements.length) return {};
  return {
    nooks: nookPlacements,
    buildNook: (placement) => window.Nooks.buildSlot(placement, {
      editable: nooksEditing,
      onRemove: removeNook,
    }),
    onNookRefused: (placement) => {
      showToast(`${placement.name} is wider than this shelf — it is not being shown.`);
    },
  };
}

async function removeNook(placement) {
  try {
    const res = await fetch(`/api/nooks/placements/${placement.id}`, { method: 'DELETE' });
    if (!res.ok) throw new Error();
    nookPlacements = (await res.json()).placements || [];
    await loadBooks(searchEl.value);
    showToast(`${placement.name} taken off the shelf.`);
  } catch (err) { showToast('Could not remove that nook.'); }
}

async function placeNook(slug, position) {
  try {
    const res = await fetch('/api/nooks/placements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ library: CURRENT_LIBRARY, slug, position }),
    });
    if (!res.ok) throw new Error();
    nookPlacements = (await res.json()).placements || [];
    await loadBooks(searchEl.value);
  } catch (err) { showToast('Could not place that nook.'); }
}

/* ---- the drawer ---- */

const nookBtn = document.getElementById('nook-btn');
const nookDrawer = document.getElementById('nook-drawer');

function renderNookDrawer() {
  const body = document.getElementById('nook-drawer-body');
  if (!body) return;
  body.innerHTML = nookModels.map((m) => `
    <div class="nook-chip" data-slug="${escapeHtml(m.slug)}" data-aspect="${m.aspect}">
      <b>${escapeHtml(m.name)}</b>
      <i>${m.aspect > 1 ? 'wide' : 'tall'}</i>
    </div>`).join('');
}

if (nookBtn) {
  nookBtn.addEventListener('click', () => {
    if (!nooksMeaningful()) {
      showToast('Clear the search and filters first — a nook has no place in a filtered shelf.');
      return;
    }
    nooksEditing = !nooksEditing;
    nookBtn.setAttribute('aria-pressed', String(nooksEditing));
    nookDrawer.hidden = !nooksEditing;
    loadBooks(searchEl.value);
  });
}

const nookToggle = document.getElementById('nook-drawer-toggle');
if (nookToggle) {
  nookToggle.addEventListener('click', () => nookDrawer.classList.toggle('closed'));
}

/* Drag a nook out of the drawer and onto the shelf. The caret shows which
   gap it will take; dropping puts it there and the books shuffle along. */
if (nookDrawer) {
  let drag = null, ghost = null, caret = null;

  nookDrawer.addEventListener('pointerdown', (e) => {
    const chip = e.target.closest('.nook-chip');
    if (!chip) return;
    e.preventDefault();
    drag = { slug: chip.dataset.slug, name: chip.querySelector('b').textContent, index: 0, row: null };
    ghost = document.createElement('div');
    ghost.className = 'nook-ghost';
    ghost.textContent = drag.name;
    document.body.appendChild(ghost);
    caret = document.createElement('div');
    caret.className = 'nook-caret';
    document.body.appendChild(caret);
    onMove(e);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onDrop, { once: true });
  });

  function onMove(e) {
    if (!drag) return;
    ghost.style.left = `${e.clientX}px`;
    ghost.style.top = `${e.clientY}px`;
    ghost.style.display = 'none';
    const under = document.elementFromPoint(e.clientX, e.clientY);
    ghost.style.display = '';
    const row = under && under.closest ? under.closest('.bookcase .row') : null;

    document.querySelectorAll('.row.nook-drop').forEach((r) => r.classList.remove('nook-drop'));
    if (!row) { drag.row = null; caret.style.display = 'none'; return; }
    row.classList.add('nook-drop');
    caret.style.display = '';

    /* Which gap: before the first element whose midpoint is right of the
       pointer. The index it maps to is a count of *books* before it, since
       that is what a placement stores. */
    const rows = [...document.querySelectorAll('.bookcase .row')];
    let books = 0;
    for (const r of rows) {
      if (r === row) break;
      books += [...r.children].filter((c) => c.classList.contains('book-spine')).length;
    }
    const kids = [...row.children];
    let idx = kids.length;
    for (let i = 0; i < kids.length; i++) {
      const kr = kids[i].getBoundingClientRect();
      if (e.clientX < kr.left + kr.width / 2) { idx = i; break; }
    }
    drag.index = books + kids.slice(0, idx).filter((c) => c.classList.contains('book-spine')).length;
    drag.row = row;

    const rr = row.getBoundingClientRect();
    const x = idx < kids.length
      ? kids[idx].getBoundingClientRect().left - 2
      : (kids.length ? kids[kids.length - 1].getBoundingClientRect().right + 2 : rr.left + 18);
    const h = window.Nooks ? window.Nooks.height : 244;
    caret.style.left = `${x - 1}px`;
    caret.style.top = `${rr.bottom - h}px`;
    caret.style.height = `${h}px`;
  }

  function onDrop() {
    window.removeEventListener('pointermove', onMove);
    document.querySelectorAll('.row.nook-drop').forEach((r) => r.classList.remove('nook-drop'));
    if (caret) caret.remove();
    const d = drag, g = ghost;
    drag = null; ghost = null;
    if (g) g.remove();
    if (d && d.row) placeNook(d.slug, d.index);
  }
}
