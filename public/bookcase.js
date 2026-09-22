/* ============================================================================
   bookcase.js — the shelf view.

   Renders a list of books as spines standing in an antique bookcase. Hovering
   a spine pulls the volume out of the case and turns it to show its cover,
   with a bookmark carrying the title and author.

   Design notes worth keeping in mind if you change this:

   * Nothing here is random. A book is bound in the average colour of its own
     cover art, and stands as tall as the volume really is when the lookup
     knew its dimensions. Where those facts are missing the fallbacks are a
     hash of the ISBN, not a random number, so the same book looks the same on
     every device and after every reload. Thickness comes from the page count.
   * The average cover colour is measured once, in the browser, and then
     written back to the server, so it is measured once for the whole library
     rather than once per page load. See measureCovers() at the foot of the
     file and /api/books/:id/cover, which exists so the canvas is not tainted.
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

  /* The six cloths a book falls back to when it has no cover to take its
     colour from. Deliberately fixed rather than themed — a book's binding
     does not change when the room does. */
  var CLOTH = [
    ['#7a3227', '#2e120d'],
    ['#33513f', '#121d16'],
    ['#8a6420', '#332407'],
    ['#3f3a5c', '#191625'],
    ['#6b3b2a', '#26130e'],
    ['#2b4250', '#0e161b']
  ];

  var CLEARANCE = 10;    // just breathing room at the end of a run
  /* How far the books after an open one step aside. It is reserved out of
     every row's width when the shelves are packed, so the shuffle happens
     entirely inside the case: no book and no nook is ever pushed out past a
     pilaster, and whatever no longer fits simply stands on the next shelf.
     Must match --push in the stylesheet; the rows are told it explicitly so
     the two cannot drift apart. */
  var PUSH = 130;
  var DWELL = 150;       // how long the pointer must settle before a book opens
  var PERSPECTIVE = 2600;
  var LIFT_Z = 84;
  var MAG = PERSPECTIVE / (PERSPECTIVE - LIFT_Z);
  var GAP = 4;           // space between spines
  var PAD_LEFT = 18;
  var PAD_RIGHT = 14;
  var PILASTER = 22;
  var MIN_NOOK_H = 96;   // below this a nook is not worth drawing at all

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

  /* ------------------------------------------------- binding from a cover */

  function hexOf(value) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(value == null ? '' : value).trim());
    return m ? '#' + m[1].toLowerCase() : null;
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var l = (max + min) / 2, h = 0, s = 0;
    if (max !== min) {
      var d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return { h: h, s: s, l: l };
  }

  function hslToHex(h, s, l) {
    function f(n) {
      var k = (n + h * 12) % 12;
      var a = s * Math.min(l, 1 - l);
      var v = l - a * Math.max(-1, Math.min(Math.min(k - 3, 9 - k), 1));
      return Math.round(Math.max(0, Math.min(1, v)) * 255);
    }
    return '#' + [f(0), f(8), f(4)].map(function (v) {
      return ('0' + v.toString(16)).slice(-2);
    }).join('');
  }

  /* A cover's average colour is usually far too pale, or too bright, to bind
     a book in: a shelf of them would read as a row of pastel slabs. The hue
     is kept and the lightness and saturation are pulled into the same band
     the six cloths occupy, which is what makes a wall of real covers still
     look like a wall of books. The second colour is the edge shadow. */
  function bindingFrom(hex) {
    var h = hexOf(hex);
    if (!h) return null;
    var r = parseInt(h.slice(1, 3), 16),
        g = parseInt(h.slice(3, 5), 16),
        b = parseInt(h.slice(5, 7), 16);
    var c = rgbToHsl(r, g, b);
    /* A grey or white cover has no hue to keep — inventing one would bind a
       black-and-white photograph in pink. It stays grey, just darker. */
    var s = c.s < 0.06 ? 0 : Math.min(0.58, Math.max(0.15, c.s));
    var l = Math.min(0.40, Math.max(0.21, c.l));
    return [
      hslToHex(c.h, s, l),
      hslToHex(c.h, Math.min(0.72, s + 0.1), Math.max(0.04, l * 0.34))
    ];
  }

  function clothOf(book) {
    return bindingFrom(book && book.cover_color) || CLOTH[seedOf(book) % CLOTH.length];
  }

  /* Thickness follows the page count when we know it, so a doorstop looks
     like a doorstop. Height follows the volume's real height when the lookup
     reported dimensions — a picture book then stands over a paperback the way
     it does in life — and otherwise falls back to a stable hash. */
  var MIN_H = 132, MAX_H = 248, PX_PER_CM = 8.6;

  function geometry(book) {
    var seed = seedOf(book);
    var pages = Number(book.page_count) || 0;
    var w = pages
      ? Math.round(Math.min(42, Math.max(20, 18 + pages / 18)))
      : 22 + (seed % 17);
    var cm = Number(book.height_cm) || 0;
    var h = cm >= 8 && cm <= 45
      ? Math.round(Math.min(MAX_H, Math.max(MIN_H, cm * PX_PER_CM)))
      : 162 + ((seed >> 5) % 42);
    return { w: w, h: h };
  }

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* How heavy a keyline the lettering needs, from the cloth it is lettered
     onto. Relative luminance, mapped so a dark leather gets nothing and a
     pale linen gets a full one; above `FLIP` the cream ink cannot work at
     all however it is outlined, so the ink goes dark and the keyline light. */
  var EDGE_FROM = 0.26, EDGE_TO = 0.58, FLIP = 0.66;

  function luminanceOf(hex) {
    var h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length !== 6) return 0.3;
    var r = parseInt(h.slice(0, 2), 16) / 255;
    var g = parseInt(h.slice(2, 4), 16) / 255;
    var b = parseInt(h.slice(4, 6), 16) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function inkEdgeFor(hex) {
    var L = luminanceOf(hex);
    var e = (L - EDGE_FROM) / (EDGE_TO - EDGE_FROM);
    return { edge: Math.max(0, Math.min(1, e)).toFixed(2), flip: L > FLIP };
  }

  function spineColor(book) {
    return clothOf(book)[0];
  }

  function spineGradient(cloth) {
    return 'linear-gradient(90deg,' + cloth[1] + ',' + cloth[0] + ' 24%,' +
           cloth[0] + ' 74%,' + cloth[1] + ')';
  }

  /* ------------------------------------------------------ how it is bound */

  /* Seven ways a book on this shelf can be bound. Which one a book gets comes
     from its own hash, so a shelf has real variety in it and no two reloads
     disagree. The look of each lives in style.css under `data-binding`.

       banded    — antique leather worked over raised sewing hubs
       panelled  — cloth with double gilt rules at head and tail
       jacket    — a modern printed dust jacket
       library   — buckram with a typed paper label and a call number
       half      — half-bound: a leather spine over quiet boards
       paper     — a mass-market paperback, matte and creased
       folio     — a tall ornate binding with several gilt panels           */
  var BINDINGS = ['banded', 'panelled', 'jacket', 'library', 'half', 'paper', 'folio'];

  /* The silk headband at the head and tail of a sewn spine. Two-tone, and off
     the book's own seed so it isn't the same stripe forty times over. */
  var HEADBANDS = [
    ['#e0d2ad', '#8c4a3c'], ['#d9cfb4', '#2f4a3a'], ['#e6d9b6', '#2a3a58'],
    ['#cfc3a2', '#5a3a6b'], ['#e2d6b2', '#7a3227'], ['#d5cbae', '#3c3c44'],
    ['#efe2bd', '#1f3f44'], ['#c9bd9c', '#6b4a12']
  ];

  /* A ribbon place-marker, on the books that have one, showing at the head. */
  var RIBBONS = ['#a8232b', '#2f4a3a', '#2a3a58', '#6b4a12', '#5a3a6b', '#7a3227'];

  /* The little device a publisher blocks at the foot of a spine. */
  var DEVICES = ['◆', '●', '❖', '❀', '✵', '✻'];

  function bindingOf(book) {
    return BINDINGS[(seedOf(book) >>> 7) % BINDINGS.length];
  }

  /* An author's surname is what goes on a spine, not the whole credit line. */
  function surnameForSpine(authors) {
    var first = String(authors || '').split(/,|;| and /)[0].trim();
    if (!first) return '';
    var parts = first.split(/\s+/);
    return parts[parts.length - 1];
  }

  /* ---------------------------------------------------------------- build */

  function buildBook(book, options) {
    var g = geometry(book);
    var cloth = clothOf(book);
    var seed = seedOf(book);
    var binding = bindingOf(book);
    var band = HEADBANDS[(seed >>> 13) % HEADBANDS.length];
    /* Four or six raised bands — always an even number, and spaced so the run
       reads the same upside down. Each ridge sits in the MIDDLE of its share
       of the spine rather than at the end of it, which is what makes the gap
       above the first band equal to the gap below the last. */
    var hubs = 4 + ((seed >>> 17) % 2) * 2;

    var el = document.createElement('div');
    el.className = 'book-spine';
    if (book.status === 'checked_out' || Number(book.available_count) === 0) {
      el.classList.add('is-out');
    }
    el.dataset.id = book.id;
    el.dataset.binding = binding;
    el.tabIndex = 0;
    el.style.setProperty('--w', g.w + 'px');
    el.style.setProperty('--h', g.h + 'px');
    el.style.setProperty('--hub-gap', ((g.h - 32) / hubs).toFixed(1) + 'px');
    el.style.setProperty('--band-a', band[0]);
    el.style.setProperty('--band-b', band[1]);
    /* which way the light has faded the cloth, and how far along the spine */
    el.style.setProperty('--sun', (14 + (seed >>> 21) % 40) + '%');
    /* the keyline round the lettering, sized to the cloth underneath it */
    var ink = inkEdgeFor(cloth[0]);
    el.style.setProperty('--edge', ink.edge);
    if (ink.flip) el.classList.add('ink-dark');
    el.title = (book.title || 'Untitled') + (book.authors ? ' — ' + book.authors : '');

    /* The title is the only lettering on a spine. The author's surname used to
       be let down below it, but between them they were crowding short spines
       and forcing titles into an ellipsis — and a title that has been cut to
       "Ghost Town at …" tells you less than the same title set two points
       smaller. The whole column is the title's now, and it is set to fit. */
    var roomy = g.w >= 27;
    var device = roomy && g.h > 170
      ? '<i class="device">' + DEVICES[(seed >>> 3) % DEVICES.length] + '</i>'
      : '';
    /* about one book in three is keeping someone's place */
    var ribbon = (seed % 3) === 0
      ? '<i class="ribbon" style="background:' + RIBBONS[(seed >>> 9) % RIBBONS.length] + '"></i>'
      : '';

    /* A book with no jacket art is not a blank rectangle: it is a plain cloth
       board with its title and author printed on it, which is what a book
       without a jacket actually looks like. */
    var coverOpen = book.cover_url
      ? '<div class="cover has-art" style="background-image:url(\'' + esc(book.cover_url) +
        '\');background-size:cover;background-position:center">'
      : '<div class="cover is-blank" style="background:linear-gradient(150deg,' + cloth[0] + ',' + cloth[1] + ')">' +
        '<span class="plate">' +
          '<b>' + esc(book.title || 'Untitled') + '</b>' +
          '<i>' + esc(book.authors || '') + '</i>' +
        '</span>' +
        '<i class="boardrule"></i>';

    var removeBtn = options && options.removable === false
      ? ''
      : '<button class="remove" type="button" title="Remove from library" data-id="' + esc(book.id) + '">✕</button>';

    el.innerHTML =
      '<div class="vol">' +
        ribbon +
        '<div class="spine" style="background:' + spineGradient(cloth) + '">' +
          '<i class="grain"></i>' +
          '<i class="sunning"></i>' +
          '<i class="hubs"></i>' +
          '<i class="rules"></i><i class="rules tail"></i>' +
          '<span class="title">' + esc(book.title || 'Untitled') + '</span>' +
          device +
          '<i class="foot"></i>' +
          '<i class="bumps"></i>' +
          '<i class="wear"></i>' +
        '</div>' +
        coverOpen + removeBtn + '</div>' +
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
  /* ------------------------------------------------------------ the nooks */

  /* A nook is furniture standing in the run of books, and it is packed here
     with them rather than dropped in afterwards — which is the whole reason
     the books shuffle along to make room and the ones that fall off the end
     drop to the board below, exactly as they do when a book is added.

     A placement carries a *position in the book order*, not a board and a
     slot: the boards are drawn, not stored, and how many there are changes
     with the width of the window. Inserting at that index is therefore the
     only thing that survives a resize.

     A nook wider than the board is stood down to fit rather than thrown out —
     it keeps its proportions and loses height, which on a phone is the
     difference between a small shop front and no shop front at all. Only one
     too small to be worth drawing at that point is left out and reported.

     bookcase.js knows nothing about how a nook is drawn. options.buildNook
     hands back an element with a --w on it; everything past that is the
     caller's business. With no buildNook there are simply no nooks, which is
     what the home page and the little library cases want. */
  function withNooks(elements, avail, options) {
    var nooks = options.nooks;
    if (!nooks || !nooks.length || typeof options.buildNook !== 'function') return elements;

    var placed = [], refused = [];
    nooks.forEach(function (nook) {
      var el = options.buildNook(nook);
      if (!el) return;
      var w = parseFloat(el.style.getPropertyValue('--w')) || 0;
      var h = parseFloat(el.style.getPropertyValue('--h')) || w;
      if (w > avail) {
        var k = avail / w;
        if (h * k < MIN_NOOK_H) { refused.push(nook); return; }
        el.style.setProperty('--w', Math.floor(avail) + 'px');
        el.style.setProperty('--h', Math.round(h * k) + 'px');
      }
      placed.push({ at: Math.max(0, Math.min(elements.length, Number(nook.position) || 0)), el: el });
    });
    if (refused.length && typeof options.onNookRefused === 'function') {
      refused.forEach(options.onNookRefused);
    }
    if (!placed.length) return elements;

    /* Back to front, so an earlier insertion cannot shift a later index. */
    placed.sort(function (a, b) { return b.at - a.at; });
    var out = elements.slice();
    placed.forEach(function (p) { out.splice(p.at, 0, p.el); });
    return out;
  }

  /* A row is filled only to `avail` less one push, because the last thing on
     it still has to be able to step that far to the right without leaving the
     case. Whatever no longer fits goes on to the next shelf — and since the
     shelves are drawn from this list, a shelf that does not exist yet is
     created by the overflow itself.

     On a narrow window the reserve is capped at a third of the board, so a
     phone does not end up with two books a shelf; and a single item wider
     than the whole reserve-less board still stands alone rather than being
     dropped. */
  function packShelves(elements, avail) {
    var reserve = Math.min(PUSH, Math.floor(avail / 3));
    var room = Math.max(120, avail - reserve);
    var rows = [];
    var cur = [];
    var used = 0;
    elements.forEach(function (el) {
      var w = parseFloat(el.style.getPropertyValue('--w')) || 30;
      if (cur.length && used + GAP + w > room) {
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

  /* Belt and braces: whatever the packing decided, no row is allowed a push
     bigger than the board actually left to its right. A row that somehow ends
     flush — one enormous nook, a resize caught mid-flight — simply pushes
     less far instead of pushing a book off the end. */
  function fitPush(container) {
    container.querySelectorAll('.bookcase .row').forEach(function (row) {
      var last = row.lastElementChild;
      if (!last) return;
      var edge = row.getBoundingClientRect().right - PAD_RIGHT;
      var room = Math.max(0, Math.floor(edge - last.getBoundingClientRect().right));
      row.style.setProperty('--push', Math.min(PUSH, room) + 'px');
    });
  }

  function div(cls) {
    var d = document.createElement('div');
    d.className = cls;
    return d;
  }

  /* A long title on a short spine is set smaller rather than cut off — which
     is what a real binder does too. */
  /* A long title on a short spine is set smaller rather than cut off — which
     is what a real binder does too, and now that the title has the whole
     column to itself there is a lot further it can go before it runs out.
     Down to 6px: past that it stops being readable anyway, and a title that
     long on a spine that short cannot be helped. */
  function fitSpineType(root) {
    root.querySelectorAll('.spine .title').forEach(function (span) {
      for (var fs = 13; fs >= 6; fs -= 0.5) {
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
      nudgeNooks();
    }

/* Anything standing in the row that is drawn somewhere other than the DOM
       — a nook's model — has to be told the row is about to move, because a
       CSS transition raises no event it can follow. */
    function nudgeNooks() {
      if (window.Nooks && typeof window.Nooks.pump === 'function') window.Nooks.pump(760);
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
    elements = withNooks(elements, avail, options);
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
    fitPush(container);
    cancelDrift(container);
    measureCovers(books);
  }

  /* ------------------------------------------------ measuring the covers */

  /* A book with a cover but no colour on record is measured once: the cover
     is loaded back through our own origin (so reading the canvas is allowed),
     averaged, written to the server, and the spines already on screen are
     re-tinted in place rather than redrawn — redrawing would drop whichever
     book the pointer is currently holding open.

     Deliberately unhurried: a few at a time, and each book only ever once per
     page. A failure is silent and simply leaves the book on its hash cloth. */
  var COLOR_PARALLEL = 3;
  var colorQueue = [];
  var colorActive = 0;
  var colorSeen = Object.create(null);

  function measureCovers(books) {
    if (!books || !books.length) return;
    books.forEach(function (book) {
      if (!book || !book.cover_url || hexOf(book.cover_color)) return;
      if (colorSeen[book.id]) return;
      colorSeen[book.id] = true;
      colorQueue.push(book);
    });
    pumpColorQueue();
  }

  function pumpColorQueue() {
    while (colorActive < COLOR_PARALLEL && colorQueue.length) {
      colorActive++;
      measureOne(colorQueue.shift(), function () {
        colorActive--;
        pumpColorQueue();
      });
    }
  }

  function measureOne(book, done) {
    var img = new Image();
    var settled = false;
    function finish(hex) {
      if (settled) return;
      settled = true;
      if (hex) applyMeasuredColor(book, hex);
      done();
    }
    img.onload = function () { finish(averageOf(img)); };
    img.onerror = function () { finish(null); };
    /* A cover pasted in as a data: URL is already ours and reads straight off
       the canvas; a remote one comes back through our own origin. */
    img.src = /^data:image\//i.test(book.cover_url)
      ? book.cover_url
      : '/api/books/' + encodeURIComponent(book.id) + '/cover';
  }

  /* The paper margin round a cover is usually white and would wash the
     average out, so near-white and near-black pixels are left out — unless
     that leaves almost nothing, in which case the plain average is honest.
     Channels are averaged in square, which is what keeps a red-and-blue cover
     from coming out grey. */
  function averageOf(img) {
    try {
      var W = 32, H = 48;
      var canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, W, H);
      var data = ctx.getImageData(0, 0, W, H).data;
      var sums = [0, 0, 0], kept = 0;
      var all = [0, 0, 0], total = 0;
      for (var i = 0; i < data.length; i += 4) {
        var r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
        if (a < 128) continue;
        all[0] += r * r; all[1] += g * g; all[2] += b * b;
        total++;
        var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        if (mn > 232 || mx < 18) continue;
        sums[0] += r * r; sums[1] += g * g; sums[2] += b * b;
        kept++;
      }
      if (!total) return null;
      var use = kept >= total * 0.12 ? sums : all;
      var n = kept >= total * 0.12 ? kept : total;
      return '#' + use.map(function (sq) {
        var v = Math.round(Math.sqrt(sq / n));
        return ('0' + Math.max(0, Math.min(255, v)).toString(16)).slice(-2);
      }).join('');
    } catch (err) {
      return null;   // a tainted canvas, or no 2d context
    }
  }

  function applyMeasuredColor(book, hex) {
    book.cover_color = hex;
    var cloth = bindingFrom(hex);
    if (!cloth) return;
    var id = String(book.id);
    document.querySelectorAll('.book-spine').forEach(function (el) {
      if (el.dataset.id !== id) return;
      var sp = el.querySelector('.spine');
      if (sp) sp.style.background = spineGradient(cloth);
      var ink = inkEdgeFor(cloth[0]);
      el.style.setProperty('--edge', ink.edge);
      el.classList.toggle('ink-dark', ink.flip);
    });
    document.querySelectorAll('.mini-spine').forEach(function (el) {
      if (el.dataset.id === id) el.style.background = cloth[0];
    });
    fetch('/api/books/' + encodeURIComponent(book.id) + '/cover-color', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ color: hex })
    }).catch(function () { /* the colour still shows this session */ });
  }

  /* A miniature of a spine, for the little bookcases that stand in for a
     whole library on the home page. Same seed, so a book's colour there
     matches its colour on the real shelf. */
  function miniSpine(book) {
    var g = geometry(book);
    return {
      w: Math.max(5, Math.round(g.w * 0.34)),
      /* capped: a real shelf can take a 25cm atlas, a thumbnail case can't */
      h: Math.min(88, Math.round(g.h * 0.42)),
      color: clothOf(book)[0]
    };
  }

  window.Bookcase = { render: render, spineColor: spineColor, miniSpine: miniSpine, redraw: draw };
})();
