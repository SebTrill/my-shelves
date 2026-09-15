/* ============================================================================
   bookcase.js — the shelf view.

   Renders a list of books as spines standing in an antique bookcase. Hovering
   a spine pulls the volume out of the case and turns it to show its cover,
   with a bookmark carrying the title and author.

   Design notes worth keeping in mind if you change this:

   * Nothing here is random. A book's spine thickness comes from its page
     count, its height and binding cloth from a hash of its ISBN. The same
     book therefore looks the same on every device and after every reload.
   * A shelf is filled, not laid out by CSS: books are packed onto a board
     until the board runs out of width, then a new shelf level is hung
     beneath the one above inside the same carcase.
   * The slot a book occupies never moves and is the only thing that answers
     the pointer. The volume that swings out is transparent to the mouse, so
     an open book can lie across its neighbours without stealing their hover.
   * A book opens only once the pointer has settled on it, so sweeping along
     a shelf does not set the whole row going.

   Public API:
     Bookcase.render(container, books, options)
     Bookcase.spineColor(book)
   ========================================================================= */
(function () {
  'use strict';

  /* The six cloths a book can be bound in. Deliberately fixed rather than
     themed — a book's binding does not change when the room does. */
  var CLOTH = [
    ['#7a3227', '#2e120d'],
    ['#33513f', '#121d16'],
    ['#8a6420', '#332407'],
    ['#3f3a5c', '#191625'],
    ['#6b3b2a', '#26130e'],
    ['#2b4250', '#0e161b']
  ];

  var CLEARANCE = 128;   // room the swung-open cover needs beside its hinge
  var DWELL = 150;       // how long the pointer must settle before a book opens
  var PERSPECTIVE = 2600;
  var LIFT_Z = 84;
  var MAG = PERSPECTIVE / (PERSPECTIVE - LIFT_Z);
  var GAP = 4;           // space between spines
  var PAD_LEFT = 18;
  var PAD_RIGHT = 14;
  var PILASTER = 22;

  function hash(str) {
    var h = 2166136261;
    str = String(str == null ? '' : str);
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h * 16777619) >>> 0;
    }
    return mix(h >>> 0);
  }

  /* FNV alone leaves too much structure in the low bits when the inputs are
     as similar as ISBNs are — a straight `% 6` was picking only four of the
     six cloths. A final avalanche fixes the spread. */
  function mix(h) {
    h ^= h >>> 16;
    h = Math.imul(h, 2246822507);
    h ^= h >>> 13;
    h = Math.imul(h, 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  }

  function seedOf(book) {
    return hash((book.isbn || '') + '|' + (book.title || '') + '|' + book.id);
  }

  function clothOf(book) {
    return CLOTH[seedOf(book) % CLOTH.length];
  }

  /* Thickness follows the page count when we know it, so a doorstop looks
     like a doorstop; height is arbitrary but stable. */
  function geometry(book) {
    var seed = seedOf(book);
    var pages = Number(book.page_count) || 0;
    var w = pages
      ? Math.round(Math.min(42, Math.max(20, 18 + pages / 18)))
      : 22 + (seed % 17);
    var h = 162 + ((seed >> 5) % 42);
    return { w: w, h: h };
  }

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function spineColor(book) {
    return clothOf(book)[0];
  }

  /* ---------------------------------------------------------------- build */

  function buildBook(book, options) {
    var g = geometry(book);
    var cloth = clothOf(book);
    var el = document.createElement('div');
    el.className = 'book-spine';
    if (book.status === 'checked_out' || Number(book.available_count) === 0) {
      el.classList.add('is-out');
    }
    el.dataset.id = book.id;
    el.tabIndex = 0;
    el.style.setProperty('--w', g.w + 'px');
    el.style.setProperty('--h', g.h + 'px');
    el.title = (book.title || 'Untitled') + (book.authors ? ' — ' + book.authors : '');

    var coverStyle = book.cover_url
      ? 'background-image:url(\'' + esc(book.cover_url) + '\');background-size:cover;background-position:center'
      : 'background:linear-gradient(150deg,' + cloth[0] + ',' + cloth[1] + ')';

    var removeBtn = options && options.removable === false
      ? ''
      : '<button class="remove" type="button" title="Remove from library" data-id="' + esc(book.id) + '">\u2715</button>';

    el.innerHTML =
      '<div class="vol">' +
        '<div class="spine" style="background:linear-gradient(90deg,' + cloth[1] + ',' + cloth[0] + ' 24%,' + cloth[0] + ' 74%,' + cloth[1] + ')">' +
          '<span>' + esc(book.title || 'Untitled') + '</span>' +
        '</div>' +
        '<div class="cover" style="' + coverStyle + '">' + removeBtn + '</div>' +
        '<div class="mark"><span class="tab">' +
          '<b>' + esc(book.title || 'Untitled') + '</b>' +
          '<i>' + esc(book.authors || 'Unknown author') + '</i>' +
        '</span></div>' +
      '</div>' +
      '<input type="checkbox" class="card-select-box" data-select="' + esc(book.id) + '" tabindex="-1" aria-label="Select ' + esc(book.title || 'book') + '" />';
    return el;
  }

  /* Pack books onto boards: a board takes as many spines as its width allows
     before the next board is hung beneath it. */
  function packShelves(elements, avail) {
    var rows = [];
    var cur = [];
    var used = 0;
    elements.forEach(function (el) {
      var w = parseFloat(el.style.getPropertyValue('--w')) || 30;
      if (cur.length && used + GAP + w > avail) {
        rows.push(cur);
        cur = [];
        used = 0;
      }
      cur.push(el);
      used += w + (cur.length > 1 ? GAP : 0);
    });
    if (cur.length) rows.push(cur);
    return rows;
  }

  function div(cls) {
    var d = document.createElement('div');
    d.className = cls;
    return d;
  }

  /* A long title on a short spine is set smaller rather than cut off — which
     is what a real binder does too. */
  function fitSpineType(root) {
    root.querySelectorAll('.spine span').forEach(function (span) {
      for (var fs = 13; fs >= 9; fs -= 0.5) {
        span.style.fontSize = fs + 'px';
        if (span.scrollHeight <= span.clientHeight + 1) break;
      }
    });
  }

  /* Coming forward, a book off to one side of the vanishing point also slides
     sideways. Measure that and cancel it, so an opening book stays over its
     own slot and the books before it never have to move. */
  function cancelDrift(root) {
    root.querySelectorAll('.shelf-level .row').forEach(function (row) {
      var r = row.getBoundingClientRect();
      if (!r.width) return;
      var originX = r.left + r.width / 2;
      row.querySelectorAll('.book-spine').forEach(function (b) {
        var br = b.getBoundingClientRect();
        var drift = (br.left + br.width / 2 - originX) * (MAG - 1);
        b.style.setProperty('--drift', (-drift / MAG).toFixed(2) + 'px');
      });
    });
  }

  /* ------------------------------------------------------- dwell-to-open */

  function installInteractions(container) {
    if (container.__bookcaseWired) return;
    container.__bookcaseWired = true;

    var timer = null;
    var openEl = null;

    function setOpen(el) {
      if (openEl === el) return;
      if (openEl) openEl.classList.remove('is-open');
      openEl = el;
      if (el) el.classList.add('is-open');
    }

    container.addEventListener('mouseover', function (e) {
      var b = e.target.closest ? e.target.closest('.book-spine') : null;
      clearTimeout(timer);
      if (!b) { setOpen(null); return; }
      if (openEl) { setOpen(b); return; }
      timer = setTimeout(function () { setOpen(b); }, DWELL);
    });
    container.addEventListener('mouseleave', function () {
      clearTimeout(timer);
      setOpen(null);
    });
    container.addEventListener('focusin', function (e) {
      var b = e.target.closest ? e.target.closest('.book-spine') : null;
      if (b) setOpen(b);
    });

    /* Touch: the first tap pulls the book out, the second opens it — there is
       no hover to settle with. */
    if (window.matchMedia && window.matchMedia('(hover: none)').matches) {
      container.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('.book-spine') : null;
        if (b && !b.classList.contains('is-open')) {
          e.stopImmediatePropagation();
          setOpen(b);
        }
      }, true);
    }

    container.addEventListener('keydown', function (e) {
      var b = e.target.closest ? e.target.closest('.book-spine') : null;
      if (!b) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        b.click();
      }
    });
  }

  /* --------------------------------------------------------------- render */

  function render(container, books, options) {
    options = options || {};
    if (!container) return;

    container.classList.add('bookcase-host');
    installInteractions(container);

    if (!books || !books.length) {
      container.innerHTML = '<div class="empty">' +
        (options.emptyText || 'Nothing on these shelves yet.') + '</div>';
      container.__bookcaseBooks = null;
      return;
    }

    container.__bookcaseBooks = books;
    container.__bookcaseOptions = options;

    /* The observer is installed before the first draw, not after it: a list
       inside a collapsed section has no width yet, so the first draw does
       nothing and the observer is what gets it drawn when the section opens. */
    if (!container.__bookcaseObserved && window.ResizeObserver) {
      container.__bookcaseObserved = true;
      new ResizeObserver(function () {
        var w = container.clientWidth;
        if (w && Math.abs(w - (container.__bookcaseWidth || 0)) > 2) draw(container);
      }).observe(container);
    }

    draw(container);
  }

  function draw(container) {
    var books = container.__bookcaseBooks;
    var options = container.__bookcaseOptions || {};
    if (!books) return;

    var width = container.clientWidth;
    if (!width) return;                       // not on screen yet
    container.__bookcaseWidth = width;

    var avail = Math.max(150, width - PILASTER * 2 - PAD_LEFT - PAD_RIGHT - CLEARANCE);
    var elements = books.map(function (b) { return buildBook(b, options); });
    var lines = packShelves(elements, avail);

    var carcase = div('bookcase');
    var cornice = div('cornice');
    cornice.appendChild(document.createElement('i'));   // dentil course
    carcase.appendChild(cornice);

    lines.forEach(function (line) {
      var level = div('shelf-level');
      var row = div('row');
      line.forEach(function (el) { row.appendChild(el); });
      level.appendChild(row);
      level.appendChild(div('board'));
      carcase.appendChild(level);
    });

    var plinth = div('plinth');
    plinth.appendChild(document.createElement('i'));     // shaped apron
    carcase.appendChild(plinth);

    container.replaceChildren(carcase);
    fitSpineType(container);
    cancelDrift(container);
  }

  /* A miniature of a spine, for the little bookcases that stand in for a
     whole library on the home page. Same seed, so a book's colour there
     matches its colour on the real shelf. */
  function miniSpine(book) {
    var g = geometry(book);
    return {
      w: Math.max(5, Math.round(g.w * 0.34)),
      h: Math.round(g.h * 0.42),
      color: clothOf(book)[0]
    };
  }

  window.Bookcase = { render: render, spineColor: spineColor, miniSpine: miniSpine, redraw: draw };
})();
