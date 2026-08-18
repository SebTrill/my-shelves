// libraries.js — the Libraries GALLERY page: a card per library, plus an
// "All libraries" card and a "+ Add new library" card. This page is now
// purely a picker — browsing/adding/organizing books always happens one
// library at a time on /library/:slug (library.js). Depends on common.js.

const galleryEl = document.getElementById('library-gallery');
let addingLibrary = false;

function libraryCard(lib) {
  return `
    <a class="library-gallery-card" href="/library/${encodeURIComponent(lib.slug)}">
      <span class="library-gallery-icon">${lib.icon}</span>
      <span class="library-gallery-name">${escapeHtml(lib.name)}</span>
      <span class="library-gallery-count">${lib.book_count} book${lib.book_count === 1 ? '' : 's'}</span>
    </a>
  `;
}

function renderGallery() {
  const allCount = librariesCache.reduce((sum, l) => sum + (l.book_count || 0), 0);
  const allCard = `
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
        // next thing they want to do (start adding books to it).
        location.href = `/library/${encodeURIComponent(lib.slug)}`;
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
