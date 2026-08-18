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
