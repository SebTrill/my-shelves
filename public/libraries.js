// libraries.js — the Libraries GALLERY page: a card per library, plus an
// "All libraries" card and a "+ Add new library" card. This page is now
// purely a picker — browsing/adding/organizing books always happens one
// library at a time on /library/:slug (library.js). Depends on common.js.
//
// This page doubles as the library-picker step of the "Add a Book" flow:
// arriving here as /libraries?intent=add (from the Home page's "Add a Book"
// quick link, or the "add your first one" empty-state link) means the next
// click should land the user directly on that library's Add a Book tab
// instead of its default All Books tab, and "All libraries" isn't a valid
// choice (adding a book needs exactly one concrete library) so it's hidden.

const galleryEl = document.getElementById('library-gallery');
let addingLibrary = false;

const ADD_INTENT = new URLSearchParams(location.search).get('intent') === 'add';
// Every link this page hands out to a specific library carries the intent
// forward as a `#add` hash, which library.js already knows how to jump to.
const LIBRARY_HASH = ADD_INTENT ? '#add' : '';

if (ADD_INTENT) {
  const titleEl = document.getElementById('library-picker-title');
  const hintEl = document.getElementById('library-picker-hint');
  if (titleEl) titleEl.textContent = 'Add a book — pick a library';
  if (hintEl) hintEl.textContent = 'Choose which library to add this book to (or start a new one).';
}

function libraryCard(lib) {
  return `
    <a class="library-gallery-card" href="/library/${encodeURIComponent(lib.slug)}${LIBRARY_HASH}">
      <span class="library-gallery-icon">${lib.icon}</span>
      <span class="library-gallery-name">${escapeHtml(lib.name)}</span>
      <span class="library-gallery-count">${lib.book_count} book${lib.book_count === 1 ? '' : 's'}</span>
    </a>
  `;
}

function renderGallery() {
  const allCount = librariesCache.reduce((sum, l) => sum + (l.book_count || 0), 0);
  const allCard = ADD_INTENT
    ? ''
    : `
    <a class="library-gallery-card all" href="/library/all">
      <span class="library-gallery-icon">📚</span>
      <span class="library-gallery-name">All libraries</span>
      <span class="library-gallery-count">${allCount} book${allCount === 1 ? '' : 's'}</span>
    </a>
  `;

  const cards = librariesCache.map(libraryCard).join('');

  const addCard = addingLibrary
    ? `
        <form class="library-gallery-card add-form" id="add-library-form">
          <input id="add-library-name" placeholder="Library name…" autocomplete="off" required />
          <div class="add-library-form-actions">
            <button type="submit" class="primary">Create</button>
            <button type="button" class="ghost-btn" id="add-library-cancel">Cancel</button>
          </div>
        </form>
      `
    : `
        <button class="library-gallery-card add" id="add-library-btn" type="button">
          <span class="library-gallery-icon">+</span>
          <span class="library-gallery-name">Add new library</span>
        </button>
      `;

  galleryEl.innerHTML = allCard + cards + addCard;

  const addBtn = document.getElementById('add-library-btn');
  if (addBtn) {
    addBtn.addEventListener('click', () => {
      addingLibrary = true;
      renderGallery();
      document.getElementById('add-library-name').focus();
    });
  }
  const cancelBtn = document.getElementById('add-library-cancel');
  if (cancelBtn) cancelBtn.addEventListener('click', () => { addingLibrary = false; renderGallery(); });

  const form = document.getElementById('add-library-form');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('add-library-name').value.trim();
      if (!name) return;
      try {
        const lib = await createLibrary(name);
        // Jump straight into the new library — that's almost certainly the
        // next thing they want to do (start adding books to it). If we got
        // here via the "Add a Book" flow, land directly on its Add tab.
        location.href = `/library/${encodeURIComponent(lib.slug)}${LIBRARY_HASH}`;
      } catch (err) {
        alert(err.message || 'Could not create that library.');
      }
    });
  }
}

(async function init() {
  await fetchLibraries();
  renderGallery();
})();
