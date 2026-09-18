// checkout.js — the "Check Out" page: a library picker, scan-to-find, who
// has which book and returns, plus a borrower-focused "Reading Stats" tab.
// Depends on common.js + book-ui.js (+ vendored html5-qrcode for camera scan).

const checkoutStatusEl = document.getElementById('checkout-status');
const checkedOutListEl = document.getElementById('checked-out-list');
const availableListEl = document.getElementById('available-list');
const checkoutSearchEl = document.getElementById('checkout-search');
const librarySelectRowEl = document.getElementById('library-select-row');
const overdueSectionEl = document.getElementById('overdue-section');
const overdueListEl = document.getElementById('overdue-list');
const overdueCountEl = document.getElementById('overdue-count');
const libraryPickerEl = document.getElementById('checkout-library-picker');
const libraryGalleryEl = document.getElementById('checkout-library-gallery');
const checkoutMainEl = document.getElementById('checkout-main');

// Starts as whatever the URL asks for, and stays null until we've confirmed
// that library actually exists. Nothing on this page renders against a
// guessed default — if we can't resolve a real library, the chooser is shown
// instead (see init below).
let CURRENT_LIBRARY = new URLSearchParams(location.search).get('lib') || null;
let checkoutBooksCache = [];
let checkoutBooksById = {};

function showCheckoutStatus(message, type = 'pending') {
  checkoutStatusEl.textContent = message;
  checkoutStatusEl.className = type;
}

// ============================================================
// Select Library row (Personal / School / … — no "All", no "Add new
// library": checking a book out needs one concrete library so scanning
// never has to guess which library's copy of an ISBN you mean).
// ============================================================
function renderLibrarySelectRow() {
  librarySelectRowEl.innerHTML =
    librariesCache
      .map(
        (lib) => `
        <button class="library-select-chip${CURRENT_LIBRARY === lib.slug ? ' active' : ''}" data-lib="${lib.slug}" type="button">
          ${lib.icon} ${escapeHtml(lib.name)}
        </button>
      `
      )
      .join('') +
    // Way back to the full chooser screen — useful when there are more
    // libraries than comfortably fit as chips.
    `<button class="library-select-chip change-library" id="checkout-change-library" type="button">↔ Change</button>`;
}

// ============================================================
// Library chooser screen — the first thing shown when the page can't be sure
// which library to use, instead of silently defaulting to one that may not
// exist.
// ============================================================
function renderLibraryPicker() {
  if (!librariesCache.length) {
    libraryGalleryEl.innerHTML = `
      <div class="empty checkout-picker-empty">
        You don't have any libraries yet — <a href="/libraries">create one first</a>,
        then come back here to lend books out of it.
      </div>
    `;
    return;
  }

  libraryGalleryEl.innerHTML = librariesCache
    .map(
      (lib) => `
        <button class="library-gallery-card" data-lib="${lib.slug}" type="button">
          <span class="library-gallery-icon">${lib.icon}</span>
          <span class="library-gallery-name">${escapeHtml(lib.name)}</span>
          <span class="library-gallery-count">${lib.book_count} book${lib.book_count === 1 ? '' : 's'}</span>
        </button>
      `
    )
    .join('');
}

function showLibraryPicker() {
  CURRENT_LIBRARY = null;
  const url = new URL(location.href);
  url.searchParams.delete('lib');
  history.replaceState(null, '', url);

  renderLibraryPicker();
  libraryPickerEl.hidden = false;
  checkoutMainEl.hidden = true;
}

// Commit to a library and show the actual check-out UI for it.
async function enterLibrary(slug, { push = true } = {}) {
  CURRENT_LIBRARY = slug;

  if (push) {
    const url = new URL(location.href);
    url.searchParams.set('lib', slug);
    history.pushState(null, '', url);
  }

  libraryPickerEl.hidden = true;
  checkoutMainEl.hidden = false;

  renderLibrarySelectRow();

  // The scan box was hidden while the chooser was up, so focus it now that
  // it's visible — a handheld scanner types into whatever has focus.
  const scanInput = document.getElementById('hardware-input');
  if (scanInput && currentSubTab() !== 'stats') scanInput.focus();

  await loadClassHours();
  await loadCheckoutTab();
  if (currentSubTab() === 'stats') loadCheckoutStats();
}

// ============================================================
// Class hours — the bell schedule for this library.
//
// A school lends a book for a period: "back by the end of 3rd hour". The
// schedule is set behind the ⚙ in the corner of this screen; the lending slip
// then offers the periods as numbers. The times below are only ever used to
// LABEL the buttons — the server resolves the chosen hour to a time itself, so
// the two can never drift apart.
// ============================================================
let classHours = [];
let classHourDefaults = [];

async function loadClassHours() {
  if (!CURRENT_LIBRARY) return;
  try {
    const res = await fetch(`/api/class-hours?library=${encodeURIComponent(CURRENT_LIBRARY)}`);
    const data = await res.json();
    classHours = Array.isArray(data.hours) ? data.hours : [];
    classHourDefaults = Array.isArray(data.defaults) ? data.defaults : [];
  } catch (err) {
    classHours = [];   // the slip simply falls back to a plain time picker
  }
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function hourPicker() {
  if (!classHours.length) return '';
  const buttons = classHours
    .map(
      (h) =>
        `<button type="button" class="hour-btn" data-hour="${h.hour}" title="${ordinal(h.hour)} hour — ends ${formatTime(h.ends_at)}">${h.hour}</button>`
    )
    .join('');
  return `
    <span class="hour-picker">
      <span class="cap">Back by hour</span>
      ${buttons}
      <button type="button" class="hour-btn" data-hour="" title="Pick a clock time instead">⏱ time</button>
      <input type="hidden" name="class_hour" value="" />
    </span>`;
}

function renderClassHoursGrid() {
  const grid = document.getElementById('class-hours-grid');
  if (!grid) return;
  grid.innerHTML = classHours
    .map(
      (h) => `
      <label class="class-hour-row">
        <span class="n">${h.hour}</span>
        <span class="lbl">${ordinal(h.hour)} hour ends at</span>
        <input type="time" data-hour="${h.hour}" value="${escapeHtml(h.ends_at)}" />
      </label>`
    )
    .join('');
}

const classHoursModalEl = document.getElementById('class-hours-modal');
const classHoursStatusEl = document.getElementById('class-hours-status');

document.getElementById('class-hours-btn')?.addEventListener('click', async () => {
  await loadClassHours();
  renderClassHoursGrid();
  classHoursStatusEl.textContent = '';
  classHoursStatusEl.className = 'modal-status';
  classHoursModalEl.classList.add('active');
});
document.getElementById('class-hours-close')?.addEventListener('click', () =>
  classHoursModalEl.classList.remove('active')
);
classHoursModalEl?.addEventListener('click', (e) => {
  if (e.target === classHoursModalEl) classHoursModalEl.classList.remove('active');
});
document.getElementById('class-hours-reset')?.addEventListener('click', () => {
  // The defaults came from the server with the schedule, so there is no second
  // copy of them here to fall out of step.
  if (!classHourDefaults.length) return;
  classHours = classHourDefaults.map((h) => ({ ...h }));
  renderClassHoursGrid();
  classHoursStatusEl.textContent = 'Defaults filled in — press Save to keep them.';
  classHoursStatusEl.className = 'modal-status pending';
});
document.getElementById('class-hours-save')?.addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  const hours = [...document.querySelectorAll('#class-hours-grid input[type="time"]')]
    .map((input) => ({ hour: Number(input.dataset.hour), ends_at: input.value }))
    .filter((h) => h.ends_at);
  if (hours.length !== classHours.length) {
    classHoursStatusEl.textContent = 'Every hour needs a time.';
    classHoursStatusEl.className = 'modal-status err';
    return;
  }
  btn.disabled = true;
  try {
    const res = await fetch('/api/class-hours', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ library: CURRENT_LIBRARY, hours }),
    });
    const data = await res.json();
    if (!res.ok) {
      classHoursStatusEl.textContent = data.error || 'Could not save the schedule.';
      classHoursStatusEl.className = 'modal-status err';
      return;
    }
    classHours = data.hours || hours;
    classHoursStatusEl.textContent = 'Saved ✓';
    classHoursStatusEl.className = 'modal-status ok';
    renderCheckoutLists();      // the slip's buttons carry the new times
  } catch (err) {
    classHoursStatusEl.textContent = 'Network error — is the server running?';
    classHoursStatusEl.className = 'modal-status err';
  } finally {
    btn.disabled = false;
  }
});

libraryGalleryEl.addEventListener('click', (e) => {
  const card = e.target.closest('.library-gallery-card[data-lib]');
  if (!card) return;
  enterLibrary(card.dataset.lib);
});

librarySelectRowEl.addEventListener('click', (e) => {
  if (e.target.closest('#checkout-change-library')) {
    showLibraryPicker();
    return;
  }
  const chip = e.target.closest('.library-select-chip[data-lib]');
  if (!chip || chip.dataset.lib === CURRENT_LIBRARY) return;
  enterLibrary(chip.dataset.lib);
});

// ============================================================
// Check Out / Reading Stats sub-nav
// ============================================================
const checkoutHubTabsEl = document.getElementById('checkout-hub-tabs');
const checkoutHubPanels = document.querySelectorAll('#checkout-panel-checkout, #checkout-panel-stats');
let checkoutStatsInitialized = false;

function currentSubTab() {
  return (location.hash || '').slice(1) === 'stats' ? 'stats' : 'checkout';
}

function activateCheckoutHub(name) {
  checkoutHubTabsEl.querySelectorAll('.hub-tab-btn[data-subtab]').forEach((b) => b.classList.toggle('active', b.dataset.subtab === name));
  checkoutHubPanels.forEach((p) => p.classList.toggle('active', p.dataset.subtab === name));
  if (name === 'stats' && !checkoutStatsInitialized) {
    checkoutStatsInitialized = true;
    loadCheckoutStats();
  }
}

checkoutHubTabsEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.hub-tab-btn[data-subtab]');
  if (!btn) return;
  location.hash = btn.dataset.subtab === 'stats' ? 'stats' : '';
});

window.addEventListener('hashchange', () => activateCheckoutHub(currentSubTab()));

// ============================================================
// Book modal (checkout context: Details + Borrowing tabs only)
// ============================================================
const bookModal = initBookModal({
  library: () => CURRENT_LIBRARY,
  context: 'checkout',
  onChange: async () => {
    await loadCheckoutTab();
    if (currentSubTab() === 'stats') loadCheckoutStats();
  },
});

// ============================================================
// Scan to find — the library is already chosen above, so a scanned ISBN
// either matches a book in THIS library (open it) or it doesn't exist here.
// ============================================================
initBarcodeScanner({
  hardwareInput: document.getElementById('hardware-input'),
  cameraToggle: document.getElementById('camera-toggle'),
  cameraWrap: document.getElementById('camera-wrap'),
  readerId: 'reader',
  onStatus: showCheckoutStatus,
  onDecode: async (raw) => {
    const isbn = (raw || '').trim();
    if (!isbn) return;
    showCheckoutStatus(`Looking up ${isbn}…`, 'pending');
    try {
      const res = await fetch(`/api/books/by-isbn/${encodeURIComponent(isbn)}?library=${encodeURIComponent(CURRENT_LIBRARY)}`);
      const data = await res.json();
      if (!res.ok) {
        showCheckoutStatus(data.error || `No book with that ISBN in this library.`, 'err');
        return;
      }
      showCheckoutStatus(`Found "${data.book.title}" ✓`, 'ok');
      checkoutBooksById[data.book.id] = data.book;
      bookModal.open(data.book);
    } catch (err) {
      showCheckoutStatus('Network error — is the server running?', 'err');
    }
  },
});

// ============================================================
// Checked-out / available lists
// ============================================================
function isTemporary(book) {
  return book.checkout_kind === 'temporary';
}

// A long-term loan is overdue once its due DATE has passed. A temporary
// (today-only) loan is due at a specific clock time, so it goes overdue
// during the day — compare against the time, not the end of the day.
function isOverdue(book) {
  if (!book.due_at) return false;
  const stamp = isTemporary(book) && book.due_time
    ? `${book.due_at}T${book.due_time}:00`
    : `${book.due_at}T23:59:59`;
  const due = new Date(stamp);
  return !Number.isNaN(due.getTime()) && due < new Date();
}

// "14:30" -> "2:30 PM" (kept local to the browser, which is where the person
// reading it actually is).
function formatTime(hhmm) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function dueDescription(book) {
  if (!book.due_at) return 'no due date';
  if (isTemporary(book)) {
    // A loan tied to a period says the period, since that is what the borrower
    // was told — the clock time follows it in brackets.
    const when = book.class_hour
      ? `end of ${ordinal(Number(book.class_hour))} hour (${formatTime(book.due_time)})`
      : formatTime(book.due_time);
    return book.due_at === todayIso()
      ? `due back today at ${when}`
      : `was due ${escapeHtml(book.due_at)} at ${when}`;
  }
  return `due ${escapeHtml(book.due_at)}`;
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function checkedOutItem(book) {
  const overdue = isOverdue(book);
  const temp = isTemporary(book);
  const kindBadge = temp
    ? '<span class="badge-temp">⏱ Today only</span>'
    : '<span class="badge-standard">Long-term</span>';

  return `
    <div class="checkout-item${overdue ? ' overdue' : ''}" data-id="${book.id}">
      <div class="thumb" ${coverStyleAttr(book)}></div>
      <div class="meta">
        <div class="title">${escapeHtml(book.title || 'Untitled')}</div>
        <div class="authors">${escapeHtml(book.authors || '')}</div>
        <div class="borrower-line">
          ${kindBadge}
          Checked out to ${escapeHtml(book.borrower || 'someone')} — ${dueDescription(book)}
          ${overdue ? '<span class="badge-overdue">Overdue</span>' : ''}
        </div>
      </div>
      <button class="return-btn" data-id="${book.id}" data-loan="${book.loan_id || ''}" type="button">↩ Mark returned</button>
    </div>
  `;
}

// The dedicated overdue list at the top of the tab: cover, title, who has it,
// and a way to clear it — deliberately louder than the normal list.
function overdueItem(book) {
  return `
    <div class="checkout-item overdue" data-id="${book.id}">
      <div class="thumb" ${coverStyleAttr(book)}></div>
      <div class="meta">
        <div class="title">${escapeHtml(book.title || 'Untitled')}</div>
        <div class="overdue-borrower">${escapeHtml(book.borrower || 'someone')}</div>
        <div class="borrower-line">
          ${isTemporary(book) ? '<span class="badge-temp">⏱ Today only</span>' : '<span class="badge-standard">Long-term</span>'}
          ${dueDescription(book)}
        </div>
      </div>
      <button class="return-btn" data-id="${book.id}" data-loan="${book.loan_id || ''}" type="button">↩ Mark returned</button>
    </div>
  `;
}

function availableItem(book) {
  return `
    <div class="checkout-item" data-id="${book.id}">
      <div class="thumb" ${coverStyleAttr(book)}></div>
      <div class="meta">
        <div class="title">${escapeHtml(book.title || 'Untitled')}</div>
        <div class="authors">${escapeHtml(book.authors || '')}</div>
      </div>
      <form class="checkout-form" data-id="${book.id}">
        <input name="borrower" placeholder="Borrower name" autocomplete="off" required />
        <label class="temp-toggle" title="A book being used just for today, due back at a set time">
          <input type="checkbox" name="temporary" /> Today only
        </label>
        <input name="due_at" type="date" title="Due date" />
        ${hourPicker()}
        <input name="due_time" type="time" class="due-time-input" value="17:00" title="Due back at" hidden />
        <button type="submit" class="primary">Check Out</button>
      </form>
    </div>
  `;
}

function renderCheckoutLists() {
  // One row per OPEN LOAN rather than per book: a title with three copies and
  // two of them out belongs in BOTH lists — two rows here showing who has
  // them, and still on the available list because one copy is free.
  const checkedOut = [];
  checkoutBooksCache.forEach((book) => {
    (book.currentLoans || []).forEach((loan) => {
      checkedOut.push({
        ...book,
        // The row describes this particular loan.
        borrower: loan.borrower,
        due_at: loan.due_at,
        due_time: loan.due_time,
        checkout_kind: loan.checkout_kind,
        class_hour: loan.class_hour,
        loan_id: loan.id,
      });
    });
  });

  const q = checkoutSearchEl.value.trim().toLowerCase();
  const available = checkoutBooksCache.filter((b) => {
    if ((b.available_count == null ? 1 : b.available_count) <= 0) return false;
    if (!q) return true;
    return (
      (b.title || '').toLowerCase().includes(q) ||
      (b.authors || '').toLowerCase().includes(q) ||
      (b.isbn || '').toLowerCase().includes(q)
    );
  });

  // Overdue books get their own section above everything else.
  const overdue = checkedOut.filter(isOverdue);
  overdueSectionEl.hidden = overdue.length === 0;
  overdueCountEl.textContent = overdue.length
    ? `${overdue.length} book${overdue.length === 1 ? '' : 's'} past due`
    : '';
  overdueListEl.innerHTML = overdue.map(overdueItem).join('');

  checkedOutListEl.innerHTML = checkedOut.length
    ? checkedOut.map(checkedOutItem).join('')
    : `<div class="empty">Nothing checked out right now.</div>`;

  if (bookView() === 'spines' && window.Bookcase) {
    // The shelf browses; the slip below it lends. Both live inside
    // availableListEl, so every handler already bound there still applies.
    const previous = availableListEl.querySelector('.lend-panel')?.dataset.id || '';
    availableListEl.classList.add('as-bookcase');
    availableListEl.innerHTML =
      `<div class="available-case"></div>` +
      `<div class="lend-panel" hidden></div>`;
    renderBookList(availableListEl.querySelector('.available-case'), available, {
      emptyText: 'No matching books.',
      removable: false,
    });
    const still = available.find((b) => String(b.id) === String(previous));
    if (still) openLendPanel(still);
  } else {
    availableListEl.classList.remove('as-bookcase');
    availableListEl.innerHTML = available.length
      ? available.map(availableItem).join('')
      : `<div class="empty">No matching books.</div>`;
  }
}

// Shows the lending slip for one book beneath the shelf.
// The slip sits under the whole case, which on a full shelf can be well below
// the fold — picking a spine and seeing nothing happen reads as a broken page,
// so a slip opened by hand is brought into view and the borrower field focused.
function openLendPanel(book, { reveal = false } = {}) {
  const panel = availableListEl.querySelector('.lend-panel');
  if (!panel) return;
  panel.dataset.id = book.id;
  panel.innerHTML = availableItem(book);
  panel.hidden = false;
  if (!reveal) return;
  panel.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const field = panel.querySelector('input[name="borrower"]');
  if (field) field.focus({ preventScroll: true });
}

async function loadCheckoutTab() {
  // Nothing to load until a real library has been chosen — the chooser
  // screen is on-screen in that case.
  if (!CURRENT_LIBRARY) return;
  try {
    const res = await fetch(`/api/books?library=${encodeURIComponent(CURRENT_LIBRARY)}`);
    checkoutBooksCache = await res.json();
    checkoutBooksById = {};
    checkoutBooksCache.forEach((b) => (checkoutBooksById[b.id] = b));
    renderCheckoutLists();
  } catch (err) {
    showCheckoutStatus('Network error — is the server running?', 'err');
    console.error(err);
  }
}

// Clicking anywhere on a list item (other than the Return button, or the
// check-out form's own inputs/button) opens the book's detail popup.
async function handleCheckedOutListClick(e) {
  const btn = e.target.closest('.return-btn');
  if (btn) {
    btn.disabled = true;
    try {
      // Each row IS one loan, so the button already knows whose copy is coming
      // back — no need to ask which borrower.
      const loanId = btn.dataset.loan || null;

      const res = await fetch(`/api/books/${btn.dataset.id}/checkin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(loanId ? { loan_id: loanId } : {}),
      });
      const data = await res.json();
      if (!res.ok) {
        showCheckoutStatus(data.error || 'Could not return this book.', 'err');
        btn.disabled = false;
        return;
      }
      showCheckoutStatus(`Returned "${data.book.title}" ✓`, 'ok');
      await loadCheckoutTab();
    } catch (err) {
      showCheckoutStatus('Network error — is the server running?', 'err');
      btn.disabled = false;
    }
    return;
  }

  const item = e.target.closest('.checkout-item');
  if (item) {
    const book = checkoutBooksById[Number(item.dataset.id)];
    if (book) bookModal.open(book);
  }
}

// Both the overdue section and the main checked-out list show the same rows
// with the same "Mark returned" button, so they share one handler — returning
// from either place clears the book from both lists.
checkedOutListEl.addEventListener('click', handleCheckedOutListClick);
overdueListEl.addEventListener('click', handleCheckedOutListClick);

availableListEl.addEventListener('submit', async (e) => {
  const form = e.target.closest('.checkout-form');
  if (!form) return;
  e.preventDefault();

  const fd = new FormData(form);
  const payload = Object.fromEntries(fd.entries());
  // A ticked "Today only" box turns this into a temporary loan: the server
  // pins the due date to today and requires the return time.
  if (payload.temporary) {
    payload.kind = 'temporary';
    delete payload.due_at;
    // A class hour and a clock time are alternatives, never both: whichever
    // the user picked is sent and the other is dropped, so the server is never
    // left choosing between two answers.
    if (payload.class_hour) delete payload.due_time;
    else delete payload.class_hour;
  } else {
    payload.kind = 'standard';
    delete payload.due_time;
    delete payload.class_hour;
  }
  delete payload.temporary;
  const submitBtn = form.querySelector('button');
  submitBtn.disabled = true;

  try {
    const res = await fetch(`/api/books/${form.dataset.id}/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      showCheckoutStatus(data.error || 'Could not check out this book.', 'err');
      // When every copy is out, say who has them and when each is due back —
      // otherwise "no copies left" leaves the user with nowhere to go.
      if (data.currentLoans && data.currentLoans.length) {
        const holders = data.currentLoans
          .map((l) => {
            const due = l.due_at
              ? `due ${l.due_at}${l.checkout_kind === 'temporary' && l.due_time ? ' at ' + formatTime(l.due_time) : ''}`
              : 'no due date';
            return `${l.borrower} (${due})`;
          })
          .join(', ');
        showToast(`${data.error} Currently with: ${holders}.`, 'err', {
          title: 'No copies available',
          duration: 11000,
        });
      }
      submitBtn.disabled = false;
      return;
    }
    // Use the borrower we submitted: with several copies out, the book-level
    // borrower column only summarises one of them.
    showCheckoutStatus(`Checked out "${data.book.title}" to ${payload.borrower} ✓`, 'ok');
    await loadCheckoutTab();
  } catch (err) {
    showCheckoutStatus('Network error — is the server running?', 'err');
    submitBtn.disabled = false;
  }
});

availableListEl.addEventListener('click', (e) => {
  // Ignore clicks on the check-out form's own controls — only open the
  // modal for clicks elsewhere on the card (thumbnail, title, authors).
  if (e.target.closest('form')) return;

  // In the shelf view a spine selects which book to lend.
  const spine = e.target.closest('.book-spine');
  if (spine) {
    const book = checkoutBooksById[Number(spine.dataset.id)];
    if (book) openLendPanel(book, { reveal: true });
    return;
  }

  const item = e.target.closest('.checkout-item');
  if (item) {
    const book = checkoutBooksById[Number(item.dataset.id)];
    if (book) bookModal.open(book);
  }
});

// Ticking "Today only" swaps the due-date picker for a return-time picker,
// since a temporary loan is always due back the same day.
availableListEl.addEventListener('change', (e) => {
  const box = e.target.closest('input[name="temporary"]');
  if (!box) return;
  const form = box.closest('.checkout-form');
  const dateInput = form.querySelector('input[name="due_at"]');
  const timeInput = form.querySelector('input[name="due_time"]');
  dateInput.hidden = box.checked;
  form.classList.toggle('is-temporary', box.checked);
  // With a schedule to pick from, the clock time stays out of the way until
  // the user asks for it; without one it is the only way to set a return time.
  const picker = form.querySelector('.hour-picker');
  timeInput.hidden = !box.checked || (!!picker && !form.dataset.wantsTime);
  form.querySelector('button[type="submit"]').textContent = box.checked ? 'Check out for today' : 'Check Out';
});

// Picking a class hour on the slip. The button only records WHICH hour — the
// server turns that into a time, so a corrected schedule can never leave a
// stale time behind on the form.
availableListEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.hour-btn');
  if (!btn) return;
  e.preventDefault();
  const form = btn.closest('.checkout-form');
  const picker = form.querySelector('.hour-picker');
  const field = picker.querySelector('input[name="class_hour"]');
  const timeInput = form.querySelector('input[name="due_time"]');
  const wantsTime = !btn.dataset.hour;
  const already = btn.classList.contains('on');

  picker.querySelectorAll('.hour-btn').forEach((b) => b.classList.remove('on'));
  if (already) {
    // clicking the chosen hour again clears it
    field.value = '';
    delete form.dataset.wantsTime;
    timeInput.hidden = true;
    return;
  }
  btn.classList.add('on');
  field.value = wantsTime ? '' : btn.dataset.hour;
  if (wantsTime) {
    form.dataset.wantsTime = '1';
    timeInput.hidden = false;
    timeInput.focus();
  } else {
    delete form.dataset.wantsTime;
    timeInput.hidden = true;
  }
});

initViewSwitch(document.getElementById('view-switch'), renderCheckoutLists);

checkoutSearchEl.addEventListener('input', renderCheckoutLists);

// ============================================================
// Reading Stats sub-tab (borrower stats) — same chart-drawing approach as
// the Libraries page's Reading Stats, scoped to checkout_history instead of
// reading_sessions.
// ============================================================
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
    ink: v('--chart-ink', '#2c2114'),
    muted: v('--chart-muted', '#6f6047'),
    grid: v('--chart-grid', '#e3d6b4'),
    axis: v('--chart-axis', '#c3ac7c'),
    tooltipBg: v('--chart-tooltip-bg', '#fffdf7'),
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
    x: { grid: { display: false }, border: { color: C.axis }, ticks: { color: C.muted, font: { size: 11 } } },
    y: { beginAtZero: true, grid: { color: C.grid }, border: { display: false }, ticks: { color: C.muted, font: { size: 11 }, precision: 0 } },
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

function drawBarChart(canvasId, labels, data, color, { horizontal = false } = {}) {
  const el = document.getElementById(canvasId);
  if (!el) return null;
  if (el._chart) el._chart.destroy();
  el._chart = new Chart(el, {
    type: 'bar',
    data: { labels, datasets: [{ data, backgroundColor: color, borderRadius: 4, maxBarThickness: 46 }] },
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
        { label: 'Actual', data, borderColor: color, backgroundColor: color, pointRadius: 3, pointHoverRadius: 5, borderWidth: 2, tension: 0.25, fill: false },
        { label: 'Trend', data: trend, borderColor: C.muted, borderWidth: 2, borderDash: [6, 4], pointRadius: 0, tension: 0, fill: false },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: true, position: 'bottom', labels: { color: C.muted, font: { family: '"Lora", Georgia, serif', size: 11 }, boxWidth: 18, boxHeight: 2, padding: 12 } },
        tooltip: tooltipTheme(),
      },
      scales: baseScales(),
    },
  });
  return el._chart;
}

function statTile(value, label) {
  return `<div class="stat-tile"><div class="stat-tile-value">${value}</div><div class="stat-tile-label">${label}</div></div>`;
}

const checkoutStatsFromEl = document.getElementById('checkout-stats-from');
const checkoutStatsToEl = document.getElementById('checkout-stats-to');
const checkoutStatsClearBtn = document.getElementById('checkout-stats-clear-range');
const checkoutStatsKpiRowEl = document.getElementById('checkout-stats-kpi-row');
const checkoutStatsEmptyEl = document.getElementById('checkout-stats-empty');
const checkoutStatsChartsEl = document.getElementById('checkout-stats-charts');

let lastCheckoutStats = null;

async function loadCheckoutStats() {
  if (!CURRENT_LIBRARY) return;
  const params = new URLSearchParams();
  if (checkoutStatsFromEl.value) params.set('from', checkoutStatsFromEl.value);
  if (checkoutStatsToEl.value) params.set('to', checkoutStatsToEl.value);
  params.set('library', CURRENT_LIBRARY);
  const res = await fetch(`/api/checkout-stats?${params.toString()}`);
  const data = await res.json();
  lastCheckoutStats = data;
  renderCheckoutStats(data);
}

function renderCheckoutStats(data) {
  refreshChartTheme();

  const hasData = data.totals.totalCheckouts > 0;
  checkoutStatsEmptyEl.style.display = hasData ? 'none' : '';
  checkoutStatsChartsEl.style.display = hasData ? '' : 'none';

  checkoutStatsKpiRowEl.innerHTML = [
    statTile(data.totals.totalCheckouts, 'Total checkouts'),
    statTile(data.totals.distinctBorrowers, 'Different borrowers'),
    statTile(data.totals.currentlyOut, 'Currently out'),
    // Temporary (same-day) loans tracked distinctly from long-term ones.
    statTile(data.totals.standardCheckouts ?? data.totals.totalCheckouts, 'Long-term loans'),
    statTile(data.totals.temporaryCheckouts ?? 0, 'Today-only loans'),
    statTile(data.totals.avgRating ? data.totals.avgRating.toFixed(1) + ' ★' : '—', `Avg rating (${data.totals.ratedCount} rated)`),
  ].join('');

  if (!hasData) return;

  drawBarChart('chart-top-borrowers', data.topBorrowers.map((b) => b.borrower), data.topBorrowers.map((b) => b.count), C.green, { horizontal: true });
  document.getElementById('note-top-borrowers').textContent = data.topBorrowersDropped
    ? `+${data.topBorrowersDropped} more borrower${data.topBorrowersDropped === 1 ? '' : 's'} not shown (top 10).`
    : '';

  drawBarChart('chart-most-borrowed', data.mostBorrowedBooks.map((b) => b.title), data.mostBorrowedBooks.map((b) => b.count), C.blue, { horizontal: true });
  document.getElementById('note-most-borrowed').textContent = data.mostBorrowedBooksDropped
    ? `+${data.mostBorrowedBooksDropped} more book${data.mostBorrowedBooksDropped === 1 ? '' : 's'} not shown (top 10).`
    : '';

  const avgRatingTile = document.getElementById('checkout-avg-rating-tile');
  avgRatingTile.innerHTML = data.totals.avgRating
    ? `<span class="avg-rating-value">${data.totals.avgRating.toFixed(1)} ★</span><span class="avg-rating-caption">average across ${data.totals.ratedCount} rated borrow${data.totals.ratedCount === 1 ? '' : 's'}</span>`
    : `<span class="avg-rating-caption">No borrower ratings yet.</span>`;
  drawBarChart('chart-borrower-ratings', ['1★', '2★', '3★', '4★', '5★'], data.ratingDistribution.map((r) => r.count), C.maroon);

  drawLineTrendChart('chart-checkouts-months', data.overTime.map((m) => m.month), data.overTime.map((m) => m.count), C.green);
}

checkoutStatsFromEl.addEventListener('change', loadCheckoutStats);
checkoutStatsToEl.addEventListener('change', loadCheckoutStats);
checkoutStatsClearBtn.addEventListener('click', () => {
  checkoutStatsFromEl.value = '';
  checkoutStatsToEl.value = '';
  loadCheckoutStats();
});

window.__onThemeChange = function () {
  if (lastCheckoutStats) renderCheckoutStats(lastCheckoutStats);
};

// ============================================================
// Init
// ============================================================
(async function init() {
  await fetchLibraries();
  activateCheckoutHub(currentSubTab());

  // Only trust the ?lib= value if that library still exists — it may have
  // been renamed or deleted since the link was bookmarked.
  const requested = CURRENT_LIBRARY;
  const isReal = requested && librariesCache.some((l) => l.slug === requested);

  if (isReal) {
    await enterLibrary(requested, { push: false });
    return;
  }

  // With exactly one library there's nothing to choose between, so go
  // straight in rather than making the user click through a one-card screen.
  if (librariesCache.length === 1) {
    await enterLibrary(librariesCache[0].slug, { push: false });
    return;
  }

  showLibraryPicker();
})();
