// shelf.js — a single bookshelf's page: /shelf/:id?lib=<slug>.
// Depends on common.js + book-ui.js.

const LIBRARY = new URLSearchParams(location.search).get('lib') || 'personal';

const shelfNotFoundEl = document.getElementById('shelf-not-found');
const shelfContentEl = document.getElementById('shelf-content');
const shelfDotEl = document.getElementById('shelf-dot');
const shelfTitleEl = document.getElementById('shelf-title');
const shelfCountEl = document.getElementById('shelf-count');
const deleteShelfBtn = document.getElementById('delete-shelf-btn');

const searchEl = document.getElementById('search');
const tagFilterEl = document.getElementById('tag-filter');
const genreFilterEl = document.getElementById('genre-filter');
const countEl = document.getElementById('count');
const gridEl = document.getElementById('grid');

const shelfId = Number((location.pathname.match(/\/shelf\/(\d+)/) || [])[1]);

let libraryBooksCache = [];
let currentTag = '';
let currentGenre = '';

const bookModal = initBookModal({
  library: LIBRARY,
  onChange: async () => {
    await loadShelf();
  },
});

function bookById(id) {
  return libraryBooksCache.find((b) => String(b.id) === String(id));
}

async function loadShelf() {
  if (!shelfId) {
    showNotFound();
    return;
  }

  const shelfRes = await fetch(`/api/shelves?library=${encodeURIComponent(LIBRARY)}`);
  const shelves = await shelfRes.json();
  const shelf = shelves.find((s) => s.id === shelfId);
  if (!shelf) {
    showNotFound();
    return;
  }

  shelfNotFoundEl.style.display = 'none';
  shelfContentEl.style.display = '';

  shelfDotEl.style.background = `var(--spine-${(shelves.indexOf(shelf) % 6) + 1})`;
  shelfTitleEl.textContent = shelf.name;
  shelfCountEl.textContent = `${shelf.book_count} book${shelf.book_count === 1 ? '' : 's'}`;
  const libInfo = librariesCache.find((l) => l.slug === LIBRARY);
  document.title = `${shelf.name} — ${libInfo ? libInfo.name : LIBRARY} Library`;

  await fetchShelves(LIBRARY);
  await fetchTags(LIBRARY);
  await fetchGenres(LIBRARY);
  await loadBooks(searchEl.value);
}

function showNotFound() {
  shelfNotFoundEl.style.display = '';
  shelfContentEl.style.display = 'none';
}

async function loadBooks(query = '') {
  const url = buildBooksUrl('/api/books', { q: query, shelfId, tag: currentTag, genre: currentGenre, library: LIBRARY });
  const res = await fetch(url);
  const books = await res.json();
  libraryBooksCache = books;

  countEl.textContent = `${books.length} book${books.length === 1 ? '' : 's'}`;
  renderBookList(gridEl, books, { emptyText: 'No books match this search on this shelf yet.' });
}

initViewSwitch(document.getElementById('view-switch'), () => loadBooks(searchEl ? searchEl.value : ''));

// Filters fold away behind the Refine pill, as everywhere else.
const refineBtn = document.getElementById('refine-btn');
const refinePanel = document.getElementById('refine-panel');
if (refineBtn && refinePanel) {
  refineBtn.addEventListener('click', () => {
    refinePanel.hidden = !refinePanel.hidden;
    refineBtn.classList.toggle('on', !refinePanel.hidden);
  });
  document.getElementById('refine-close').addEventListener('click', () => {
    refinePanel.hidden = true;
    refineBtn.classList.remove('on');
  });
}

gridEl.addEventListener('click', async (e) => {
  const removeBtn = e.target.closest('.remove');
  if (removeBtn) {
    await fetch(`/api/books/${removeBtn.dataset.id}`, { method: 'DELETE' });
    await loadShelf();
    return;
  }

  const card = e.target.closest('.card, .book-spine');
  if (card) {
    const book = bookById(card.dataset.id);
    if (book) bookModal.open(book);
  }
});

let searchDebounce;
searchEl.addEventListener('input', () => {
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(() => loadBooks(searchEl.value), 250);
});

tagFilterEl.addEventListener('change', () => {
  currentTag = tagFilterEl.value;
  loadBooks(searchEl.value);
});

genreFilterEl.addEventListener('change', () => {
  currentGenre = genreFilterEl.value;
  loadBooks(searchEl.value);
});

deleteShelfBtn.addEventListener('click', async () => {
  if (!confirm('Delete this shelf? Its books stay in your library, they just get un-shelved.')) return;
  await fetch(`/api/shelves/${shelfId}`, { method: 'DELETE' });
  window.location.href = `/library/${encodeURIComponent(LIBRARY)}#shelves`;
});

(async function init() {
  await fetchLibraries();
  const libInfo = librariesCache.find((l) => l.slug === LIBRARY);
  const label = libInfo ? libInfo.name : LIBRARY;
  const icon = libInfo ? libInfo.icon : '📚';
  const backLink = document.getElementById('back-to-library-link');
  backLink.textContent = `← Back to the ${label} library`;
  backLink.href = `/library/${encodeURIComponent(LIBRARY)}#shelves`;
  document.getElementById('not-found-back-link').href = `/library/${encodeURIComponent(LIBRARY)}#shelves`;
  await loadShelf();
})();
