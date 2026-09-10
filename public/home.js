// home.js — the dashboard landing page: at-a-glance stats across every
// library, a collapsible "currently reading" shelf and a collapsible
// "recently added" grid (each with its own independent library filter,
// both collapsed by default), and quick links into the rest of the app.
// Depends on common.js + book-ui.js.

const kpiRowEl = document.getElementById('home-kpi-row');
const currentlyReadingPanel = document.getElementById('currently-reading-panel');
const currentlyReadingGrid = document.getElementById('currently-reading-grid');
const currentlyReadingLibFilter = document.getElementById('currently-reading-lib-filter');
const recentlyAddedGrid = document.getElementById('recently-added-grid');
const recentlyAddedEmpty = document.getElementById('recently-added-empty');
const recentlyAddedLibFilter = document.getElementById('recently-added-lib-filter');

let homeBooksById = {};
let readingLib = 'all';
let addedLib = 'all';

function statTile(value, label) {
  return `<div class="stat-tile"><div class="stat-tile-value">${value}</div><div class="stat-tile-label">${label}</div></div>`;
}

function bookById(id) {
  return homeBooksById[id];
}

const bookModal = initBookModal({
  // No fixed library — Home shows books from every library at once, so the
  // modal resolves shelves/tags/genres per book instead.
  onChange: async () => {
    await loadDashboard();
  },
});

// ---------- Collapsible sections (collapsed by default) ----------
function initCollapsible(toggleBtn, bodyEl) {
  toggleBtn.addEventListener('click', () => {
    const expanded = toggleBtn.getAttribute('aria-expanded') === 'true';
    toggleBtn.setAttribute('aria-expanded', String(!expanded));
    toggleBtn.classList.toggle('open', !expanded);
    bodyEl.hidden = expanded;
  });
}
initCollapsible(document.getElementById('currently-reading-toggle'), document.getElementById('currently-reading-body'));
initCollapsible(document.getElementById('recently-added-toggle'), document.getElementById('recently-added-body'));

// ---------- Per-section library filters ----------
function libraryFilterOptions(selected) {
  const opts = [`<option value="all"${selected === 'all' ? ' selected' : ''}>All libraries</option>`];
  librariesCache.forEach((l) => {
    opts.push(`<option value="${l.slug}"${selected === l.slug ? ' selected' : ''}>${l.icon} ${escapeHtml(l.name)}</option>`);
  });
  return opts.join('');
}

function renderLibraryFilters() {
  currentlyReadingLibFilter.innerHTML = libraryFilterOptions(readingLib);
  recentlyAddedLibFilter.innerHTML = libraryFilterOptions(addedLib);
}

currentlyReadingLibFilter.addEventListener('click', (e) => e.stopPropagation());
recentlyAddedLibFilter.addEventListener('click', (e) => e.stopPropagation());

currentlyReadingLibFilter.addEventListener('change', () => {
  readingLib = currentlyReadingLibFilter.value;
  loadDashboard();
});
recentlyAddedLibFilter.addEventListener('change', () => {
  addedLib = recentlyAddedLibFilter.value;
  loadDashboard();
});

async function loadDashboard() {
  const params = new URLSearchParams({ readingLib, addedLib });
  const res = await fetch(`/api/home-summary?${params.toString()}`);
  const data = await res.json();

  kpiRowEl.innerHTML = [
    statTile(data.totalBooks, 'Total books'),
    statTile(data.currentlyReading, 'Currently reading'),
    statTile(data.checkedOut, 'Checked out'),
    statTile(data.totalLibraries, `Librar${data.totalLibraries === 1 ? 'y' : 'ies'}`),
  ].join('');

  homeBooksById = {};
  [...data.recentlyAdded, ...data.currentlyReadingBooks].forEach((b) => (homeBooksById[b.id] = b));

  // The whole "Currently reading" section only shows up if something,
  // somewhere, is being read — independent of this section's own filter,
  // which just narrows what's shown once it's there.
  if (data.currentlyReading > 0) {
    currentlyReadingPanel.style.display = '';
    currentlyReadingGrid.innerHTML = data.currentlyReadingBooks.length
      ? data.currentlyReadingBooks.map(bookCard).join('')
      : `<div class="empty">Nothing currently reading in this library.</div>`;
  } else {
    currentlyReadingPanel.style.display = 'none';
  }

  if (data.recentlyAdded.length) {
    recentlyAddedEmpty.style.display = 'none';
    recentlyAddedGrid.innerHTML = data.recentlyAdded.map(bookCard).join('');
  } else {
    recentlyAddedEmpty.style.display = '';
    recentlyAddedGrid.innerHTML = '';
  }
}

async function handleGridClick(e) {
  const removeBtn = e.target.closest('.remove');
  if (removeBtn) {
    await fetch(`/api/books/${removeBtn.dataset.id}`, { method: 'DELETE' });
    await loadDashboard();
    return;
  }
  const card = e.target.closest('.card');
  if (card) {
    const book = bookById(Number(card.dataset.id));
    if (book) bookModal.open(book);
  }
}

currentlyReadingGrid.addEventListener('click', handleGridClick);
recentlyAddedGrid.addEventListener('click', handleGridClick);

(async function init() {
  await fetchLibraries();
  renderLibraryFilters();
  await loadDashboard();
})();

// ============================================================
// FIND A BOOK — scan/type an ISBN to check whether it's already on one of
// your shelves. If it is, jump straight to it in its library (with its
// details open). If it isn't, offer to add it and ask which library.
// ============================================================
(function initFindABook() {
  const statusEl = document.getElementById('find-status');
  const hardwareInput = document.getElementById('find-hardware-input');
  const addModal = document.getElementById('find-add-modal');
  const addLibrariesEl = document.getElementById('find-add-libraries');
  const addStatusEl = document.getElementById('find-add-status');

  let pendingBook = null; // { isbn, meta } awaiting a library choice

  function showFindStatus(message, type = 'pending') {
    statusEl.textContent = message;
    statusEl.className = type;
  }

  function showAddStatus(message, type = 'pending') {
    addStatusEl.textContent = message;
    addStatusEl.className = type;
  }

  function closeAddModal() {
    addModal.classList.remove('active');
    pendingBook = null;
    showAddStatus('', 'pending');
  }

  document.getElementById('find-add-close').addEventListener('click', closeAddModal);
  document.getElementById('find-add-cancel').addEventListener('click', closeAddModal);
  addModal.addEventListener('click', (e) => {
    if (e.target === addModal) closeAddModal();
  });

  // Offer the book we found in the lookup APIs, with a library to file it in.
  function openAddModal(isbn, meta) {
    pendingBook = { isbn, meta };

    const coverEl = document.getElementById('find-add-cover');
    coverEl.style.backgroundImage = meta.cover_url ? `url('${meta.cover_url}')` : 'none';
    coverEl.textContent = meta.cover_url ? '' : meta.title || 'No cover';
    document.getElementById('find-add-title').textContent = meta.title || 'Untitled';
    document.getElementById('find-add-authors').textContent = meta.authors || 'Unknown author';
    document.getElementById('find-add-isbn').textContent = `ISBN ${isbn}`;

    addLibrariesEl.innerHTML = librariesCache.length
      ? librariesCache
          .map(
            (lib) => `
        <button class="find-add-library-btn" data-lib="${lib.slug}" type="button">
          <span class="find-add-library-icon">${lib.icon}</span>
          <span class="find-add-library-name">${escapeHtml(lib.name)}</span>
        </button>`
          )
          .join('')
      : '<p class="hint">You have no libraries yet — <a href="/libraries">create one first</a>.</p>';

    showAddStatus('', 'pending');
    addModal.classList.add('active');
  }

  // Commit the pending book into the chosen library, then go straight there
  // with its details open.
  addLibrariesEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('.find-add-library-btn[data-lib]');
    if (!btn || !pendingBook) return;

    const library = btn.dataset.lib;
    addLibrariesEl.querySelectorAll('button').forEach((b) => (b.disabled = true));
    showAddStatus('Adding…', 'pending');

    try {
      const res = await fetch('/api/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isbn: pendingBook.isbn, library }),
      });
      const data = await res.json();
      if (!res.ok) {
        showAddStatus(data.error || 'Could not add that book.', 'err');
        addLibrariesEl.querySelectorAll('button').forEach((b) => (b.disabled = false));
        return;
      }
      // Land on the book we just added, in the library it went into.
      location.href = `/library/${encodeURIComponent(library)}?book=${data.book.id}`;
    } catch (err) {
      showAddStatus('Network error — is the server running?', 'err');
      addLibrariesEl.querySelectorAll('button').forEach((b) => (b.disabled = false));
      console.error(err);
    }
  });

  async function findIsbn(rawIsbn) {
    const isbn = (rawIsbn || '').trim();
    if (!isbn) return;

    showFindStatus(`Checking your shelves for ${isbn}…`, 'pending');

    try {
      // 1. Do we already own it? `library=all` searches every library.
      const owned = await fetch(`/api/books/by-isbn/${encodeURIComponent(isbn)}?library=all`);
      if (owned.ok) {
        const { book } = await owned.json();
        const libLabel = (librariesCache.find((l) => l.slug === book.library) || {}).name || book.library;
        showFindStatus(`Found "${book.title}" in ${libLabel} — opening…`, 'ok');
        showToast(`"${book.title}" is already in your ${libLabel} library.`, 'ok', { duration: 4000 });
        location.href = `/library/${encodeURIComponent(book.library)}?book=${book.id}`;
        return;
      }

      // 2. Not owned — does the book exist at all?
      showFindStatus(`Not on your shelves. Looking "${isbn}" up…`, 'pending');
      const lookup = await fetch('/api/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isbn }),
      });
      const data = await lookup.json();

      if (lookup.status === 404) {
        showFindStatus(`No book found for ISBN ${isbn}.`, 'err');
        showToast(
          `We couldn't find any book with ISBN ${isbn}, and it isn't on your shelves either.`,
          'err',
          { title: "That book doesn't exist in our lookup", duration: 9000 }
        );
        return;
      }
      if (!lookup.ok) {
        showFindStatus(data.error || 'Something went wrong.', 'err');
        return;
      }
      if (data.duplicate) {
        // Raced with another tab — we do own it after all.
        location.href = `/library/${encodeURIComponent(data.book.library)}?book=${data.book.id}`;
        return;
      }

      showFindStatus(`"${data.meta.title}" isn't on your shelves yet.`, 'pending');
      openAddModal(isbn, data.meta);
    } catch (err) {
      showFindStatus('Network error — is the server running?', 'err');
      console.error(err);
    }
  }

  initBarcodeScanner({
    hardwareInput,
    cameraToggle: document.getElementById('find-camera-toggle'),
    cameraWrap: document.getElementById('find-camera-wrap'),
    readerId: 'find-reader',
    onDecode: findIsbn,
    onStatus: showFindStatus,
    focusOnLoad: false,
  });
})();
