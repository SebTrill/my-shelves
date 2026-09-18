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
const homeLibrariesEl = document.getElementById('home-libraries');
const homeDueEl = document.getElementById('home-due');
const comingBackSection = document.getElementById('coming-back-section');
const comingBackSub = document.getElementById('coming-back-sub');

// Returning a book straight from the "coming back today" strip.
homeDueEl.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-return]');
  if (!btn) return;
  btn.disabled = true;
  await fetch(`/api/books/${btn.dataset.book}/checkin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ loan_id: Number(btn.dataset.return) }),
  });
  await loadDashboard();
});

let homeBooksById = {};
let readingLib = 'all';
let addedLib = 'all';

// The hero says the state of the collection in a sentence rather than in
// four tiles — same numbers, read the way you would say them aloud.
function heroSentence(t) {
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const parts = [
    `<b>${plural(t.libraries, 'library', 'libraries')}</b>`,
    `<b>${plural(t.titles, 'title', 'titles')}</b>`,
    `<b>${plural(t.copies, 'copy', 'copies')}</b>`,
  ];
  let sentence = parts.join(', ') + '.';
  if (t.out > 0) {
    sentence += ` ${t.out === 1 ? 'One is' : t.out + ' are'} out on loan`;
    sentence += t.overdue > 0 ? ` and <b>${t.overdue} ${t.overdue === 1 ? 'is' : 'are'} overdue</b>.` : '.';
  } else {
    sentence += ' Everything is on the shelf.';
  }
  return sentence;
}

// A library is drawn as a little bookcase: one thin spine per book, sized
// and coloured the same way the real shelf does it, so the shape of the
// collection is recognisable at a glance.
function miniCase(lib) {
  const spines = (lib.spines || [])
    .map((b) => {
      const g = window.Bookcase ? window.Bookcase.miniSpine(b) : { w: 8, h: 60, color: '#6b3b2a' };
      return `<i class="mini-spine" data-id="${b.id}" style="width:${g.w}px;height:${g.h}px;background:${g.color}"></i>`;
    })
    .join('');
  const facts = [
    `<span><b>${lib.copies}</b> copies</span>`,
    `<span><b>${lib.shelves}</b> ${lib.shelves === 1 ? 'shelf' : 'shelves'}</span>`,
    lib.overdue > 0
      ? `<span class="warn"><b>${lib.overdue}</b> overdue</span>`
      : lib.out > 0
      ? `<span><b>${lib.out}</b> out</span>`
      : '<span>all in</span>',
  ].join('');
  return `
    <a class="lib" href="/library/${encodeURIComponent(lib.slug)}">
      <div class="lh">
        <h3>${lib.icon} ${escapeHtml(lib.name)}</h3>
        <span class="n">${lib.titles} title${lib.titles === 1 ? '' : 's'}</span>
      </div>
      <div class="mini-row">${spines || ''}</div>
      <div class="mini-board"></div>
      <div class="lf">${facts}</div>
    </a>`;
}

// One row per loan that is due back today or already late.
function dueRow(loan) {
  const when = loan.overdue
    ? `${loan.days_late} day${loan.days_late === 1 ? '' : 's'} late`
    : loan.checkout_kind === 'temporary' && loan.due_time
    ? `temporary loan, due ${formatTime(loan.due_time)}`
    : 'due back today';
  const cover = loan.cover_url ? ` style="background-image:url('${escapeHtml(loan.cover_url)}')"` : '';
  return `
    <div class="due${loan.overdue ? ' late' : ''}" data-loan="${loan.loan_id}">
      <div class="mini"${cover}></div>
      <div style="flex:1 1 200px;min-width:0">
        <div class="t">${escapeHtml(loan.title || 'Untitled')}</div>
        <div class="w">${escapeHtml(loan.borrower)} · ${when}</div>
      </div>
      <button class="pill" data-return="${loan.loan_id}" data-book="${loan.book_id}" type="button">Mark returned</button>
    </div>`;
}

function formatTime(hhmm) {
  if (!hhmm) return '';
  const [h, m] = String(hhmm).split(':').map(Number);
  const period = h >= 12 ? 'pm' : 'am';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, '0')} ${period}`;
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
  let data;
  try {
    const res = await fetch(`/api/home-summary?${params.toString()}`);
    if (!res.ok) throw new Error(`home-summary responded ${res.status}`);
    data = await res.json();
  } catch (err) {
    // Say so on the page rather than rendering nothing at all.
    kpiRowEl.textContent = "Couldn't reach the server — try reloading.";
    console.error('Could not load the dashboard:', err);
    return;
  }

  kpiRowEl.innerHTML = heroSentence(data.totals || {
    libraries: data.totalLibraries, titles: data.totalBooks, copies: data.totalBooks, out: data.checkedOut, overdue: 0,
  });

  homeLibrariesEl.innerHTML = (data.libraries || []).map(miniCase).join('');

  const coming = data.comingBack || [];
  comingBackSection.hidden = coming.length === 0;
  if (coming.length) {
    const late = coming.filter((l) => l.overdue).length;
    comingBackSub.textContent = late
      ? `${late} overdue · ${coming.length - late} due today`
      : `${coming.length} due today`;
    homeDueEl.innerHTML = coming.map(dueRow).join('');
  }

  homeBooksById = {};
  [...data.recentlyAdded, ...data.currentlyReadingBooks].forEach((b) => (homeBooksById[b.id] = b));

  // The whole "Currently reading" section only shows up if something,
  // somewhere, is being read — independent of this section's own filter,
  // which just narrows what's shown once it's there.
  if (data.currentlyReading > 0) {
    currentlyReadingPanel.style.display = '';
    renderBookList(currentlyReadingGrid, data.currentlyReadingBooks, {
      emptyText: 'Nothing currently reading in this library.',
    });
  } else {
    currentlyReadingPanel.style.display = 'none';
  }

  if (data.recentlyAdded.length) {
    recentlyAddedEmpty.style.display = 'none';
    renderBookList(recentlyAddedGrid, data.recentlyAdded);
  } else {
    recentlyAddedEmpty.style.display = '';
    recentlyAddedGrid.innerHTML = '';
    recentlyAddedGrid.classList.remove('as-bookcase');
  }
}

async function handleGridClick(e) {
  const removeBtn = e.target.closest('.remove');
  if (removeBtn) {
    await fetch(`/api/books/${removeBtn.dataset.id}`, { method: 'DELETE' });
    await loadDashboard();
    return;
  }
  const card = e.target.closest('.card, .book-spine');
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
