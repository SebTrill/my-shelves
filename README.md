# My Shelves

A tiny personal website for building a catalog of your books by scanning
barcodes. Works with two kinds of scanners:

- **Your phone/laptop camera** — click "Scan with camera" in the browser.
- **A USB or Bluetooth handheld barcode scanner** — just plug it in (or pair
  it) and start scanning; no drivers or special software needed.

When you scan a book's barcode (the one starting with `978` or `979`), the
app looks up the title, author, publisher, and cover image automatically
(via the Google Books API, with Open Library as a fallback), and saves it
to a local library you can search and browse.

The site has four pages, linked from the nav bar at the top: **Add a
Book** (scanning), **Library** (your catalog), **Check Out** (track
who's borrowed what), and **Reading Stats** (charts about your reading
habits). The Library page has two tabs of its own — **All Books** and
**Bookshelves** — and each bookshelf also has its own page for browsing
just that shelf.

## What's new in 3.6 — the spines, read properly

**A spine carries its title and nothing else.** The author's surname that used
to be let down below it is gone, and so is the ellipsis. A long title is now
set *smaller* until it fits — as far as 6px — rather than cut off, so
"Ghost Town at …" and "If I Ever Get Out of…" read whole. Nothing on the
shelf is truncated any more.

**Nothing is printed on a block.** The library binding's cream paper label,
the banded binding's dark sunken panel, the folio's boxed gilt panel and the
call-number sticker at the foot were all solid shapes sitting behind or around
the lettering, and at spine size they read as artefacts rather than as
stationery. They are gone. Contrast now comes from a **keyline round the
letters**, weighted per book from the luminance of its own cloth: a dark
leather gets none, a pale linen gets a full dark outline, and a cover paler
than the ink itself flips to dark lettering with a light keyline. The folio's
panel and the library's sticker survive as thin gilt rules at head and foot.

**The lettering is set lighter and wider** — 500 weight with air between the
letters, uniform across all seven bindings. At 700 it read as a label stuck to
the spine; the keyline carries the contrast now, so the weight does not have
to. A title shorter than its spine sits **centred** rather than dropping from
the head, which keeps the run from looking ragged across books of different
heights.

**The raised bands are even and symmetrical.** Four or six, never an odd
number, and each ridge now sits in the middle of its share of the spine rather
than at the end of it — so the space above the first band equals the space
below the last, and the run reads the same either way up. The marbled paper
board on half-bound books, which showed as a striped vertical bar, is gone.

**The shuffle happens inside the case.** When a book swings open, everything
after it on that shelf steps 130px to the right — **nooks included**, which is
new: a nook used to stand still and get ridden over by the cover of the book
beside it. It now travels with its neighbours, and the model travels with the
slot, because the model is positioned from the slot's own bounding rectangle
and a CSS transform is already inside that.

That room is **reserved when the shelves are packed**, not taken at the moment
it is needed: a row is filled to its width less one push. Nothing is ever
driven out past a pilaster, and whatever no longer fits simply stands on the
next shelf down — with a shelf added if there isn't one, since the boards are
drawn from the packing. On a narrow window the reserve is capped at a third of
the board so a phone doesn't end up with two books a shelf, and each row's push
is clamped once more after layout to the board actually left to its right.

Measured across every book on a full 1500px shelf: **nothing crosses either
pilaster, open or closed** (worst case 49px inside the right one, 18px inside
the left), and at 390px there is no horizontal overflow on the page at all.

**Nooks at 4 MB.** The shelf bake went from 60,000 triangles and 1024²
textures to **350,000 and 3072²** — about 4 MB a nook instead of 1 MB. At shelf
size the difference is invisible; the moment you enlarge one, the shop sign,
the window lettering and the little card in the door all read. The 62 MB master
still streams when a nook is opened. The cost is video memory rather than
bandwidth — roughly 108 MB a nook once decoded — so if it ever bites on a
phone, the answer is KTX2/Basis textures, not fewer pixels.

**Nooks are four times the model.** The shelf bake is now **350,000 triangles
and 3072² textures** — about 4 MB each, against 60,000 and 1024² before. At
shelf size the difference is invisible, which is the point: it shows when a
nook is hovered or opened, where the shop sign and the lettering on the window
now read instead of turning to mush.

    npm run nooks:bake -- --force        # re-bake at the new settings

Worth knowing: 4 MB on disk is not 4 MB on the GPU. A 3072² texture decodes to
about 36 MB of video memory whatever it cost to download, three per nook, so
roughly 108 MB each and around 450 MB for four on a shelf. Desktops will not
notice; phones might. The answer if it bites is KTX2/Basis textures rather
than fewer pixels.

No migration, and no API changes.

## What's new in 3.5 — book nooks

**There are nooks on the shelf now.** A book nook is a lit diorama that stands
in the run of books — a shop front, an alley, a greenhouse, a reading car —
and unlike everything else on this shelf it is not drawn in CSS. It is a real
3D model, loaded and rendered on a transparent WebGL layer over the page.

**The shelf itself did not change.** Every spine is the same DOM element it was
in 3.4, drawn in the same CSS, selectable and tab-focusable. A nook is a plain
`div` packed into the row by width exactly like a book; the model is lined up
to that div's bounding rectangle to the pixel, so it scrolls and reflows with
the shelf and never drifts. If WebGL is unavailable the slot simply stays
empty and nothing else about the page is affected.

**Flat until you touch it.** At rest a nook sits pushed back so its facade
lands in the plane of the page and the whole depth of the diorama lies behind
the shelf — it reads as part of the flat shelf. Hovering brings it forward,
turns it toward the pointer, and lights the inside. The lamp is in whichever
nook you are in, and only that one. Switching theme re-lights the models
rather than tinting them. `prefers-reduced-motion` keeps the lighting and
drops the movement.

**Each nook has its own camera.** One camera for the whole page means a nook
off to the side is genuinely seen from the side — it reads as leaning even
though it is standing square, which looks wrong next to a flat shelf. So the
canvas is drawn one nook at a time, into a box around that nook, with the
camera moved to sit dead in front of it.

**Click one and it opens full size**, and *that* is when the original model is
fetched — sixty-odd megabytes, with a progress bar, once per session. Drag to
turn it. On the shelf a nook is 150 px wide and a one-megabyte bake is
indistinguishable from the original; opened, it is not, so both exist.

**Where nooks live.** Press **Nooks** on a library page and the drawer opens.
Drag one onto a shelf: the books shuffle along to make room and any that fall
off the end drop to the board below, exactly as they do when a book is added.
Hover a placed nook for the ✕. A nook wider than the board is stood down to
fit rather than thrown out.

A nook is pinned to a **place in the book order**, not to a board and a slot —
the boards are drawn, not stored, and how many there are changes with the
width of the window. That means a nook keeps its place across a resize. It
also means nooks are hidden while the list is searched, filtered, grouped or
sorted away from the default, because "twelfth from the front" stops meaning
anything once half the books are missing. Clear the filter and they come back.

The nook *catalogue* is global — a model you own is available in every library
— while a *placement* belongs to one library.

### The models are not in this repo

They live in R2, and the bucket stays private: the only way out of it is
`/api/nooks/:slug/model.glb`, so the originals cannot be hot-linked. Two
objects exist per nook, and the second is written from the first:

    3d-models/<name>.glb          the master you uploaded
    3d-models/web/<name>.glb      the shelf version, ~1 MB

```bash
npm run nooks:bake                 # bake anything missing
npm run nooks:bake -- --force --tris 90000 --tex 2048
```

The bake tool's own dependencies — glTF-Transform, meshoptimizer and sharp —
are **not** in `package.json`. Between them they pull in libvips and some forty
platform-specific binaries, which have no business in the dependency tree of a
Worker that serves a bookshelf: CI would download them on every build. The
script installs them on first use with `--no-save`, so `package.json` and
`package-lock.json` are never touched and `npm ci` stays clean.

`tools/bake-nooks.mjs` pulls each master out of the bucket with `wrangler`,
decimates it, compresses the textures, and writes the result back beside it.
It authenticates as you — there are no keys in the repo. Add a ninth nook by
uploading the master and running it; it prints the one line of SQL to add.

**Why the masters cannot be used on the shelf**, measured on four nooks:

| | masters | baked |
|---|---|---|
| downloaded | 240 MB | 2.5 MB |
| triangles | 7,500,000 | 120,000 |
| video memory | ~1.2 GB | ~50 MB |

The weight is textures — three 4096² maps per model, held uncompressed by the
GPU, so 7 MB on disk becomes 64 MB in memory. Eight nooks resident would be
1.9 GB of texture alone. That is why the shelf draws the bake and the opened
view fetches the master.

### Deploying 3.5

```bash
npx wrangler d1 migrations apply DB --remote     # 0007_nooks.sql
npx wrangler deploy
```

`wrangler.jsonc` gains an `r2_buckets` binding named `MODELS`. On a plain VPS
there is no binding, so `server.js` signs its own request to R2's S3 endpoint
— set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. To work
on the app without any of that, point `NOOK_MODELS_DIR` at a folder laid out
like the bucket and the models are read off disk.

## What's new in 3.4 — seven bindings

A spine is now bound in one of **seven** ways, picked from the book's own hash:
antique leather over raised hubs with a sunken gilt panel; cloth with double
gilt rules; a printed dust jacket; library buckram with a typed label and call
number; **half-leather** with marbled paper boards showing at the hinge; a
**mass-market paperback** with read-creases down the spine and no headbands;
and a tall **folio** worked in gilt panels, set in Garamond.

On top of that, every spine carries a two-tone silk headband at head and tail,
a cloth weave, the band where the light has faded it, bumped corners and wear
down both edges. Where the spine is wide enough and the title short enough, the
**author's surname** is let down below the title and a small **publisher's
device** is blocked at the foot — the title always wins the space, and the
surname shrinks or drops rather than crowding it. About one book in three shows
a **ribbon place-marker** at the head.

## What's new in 3.3 — bindings, ruled fields, deeper paper

**The books look like books.** A spine is now bound in one of four ways, picked
from the book's own hash: antique leather over raised bands with a sunken gilt
panel; cloth with gilt rules at head and tail; a modern printed jacket; or a
library buckram with a typed paper label and a call-number sticker at the foot.
Every spine carries a two-tone silk headband at head and tail, a fine cloth
weave and wear down both edges. A book with no jacket art no longer opens as a
blank rectangle — its title and author are blocked on the cloth board inside a
ruled plate, which is what an unjacketed book actually looks like.

**The detail sheet writes on a line.** Genre, fiction/nonfiction, Lexile, grade
level and the tag field are ruled fields now rather than boxes — the same
gesture the find field on every page already uses.

**A real bug behind that.** Eight `<input>` elements in the app were written
without a `type` attribute, and the stylesheet matched `input[type="text"]`,
which does not match them. The genre and tag boxes, the new-shelf name and the
whole write-it-by-hand form were all being drawn as bare white browser
defaults. Fixed at the selector.

**Light is deeper again** — the page is a good way down from white now, with
the panels a shade above it so they still read as raised. The ink is unchanged,
so every step lowers contrast rather than raising it.

## What's new in 3.2 — real bindings, and the bell

**A book is bound in its own cover's colour.** The first time a book with a
cover is drawn on a shelf, the browser measures the average colour of that
cover and the answer is kept on the book, so it is measured once for the whole
library rather than once per visit. The colour is pulled into the same range
the six binding cloths occupy, so a wall of real covers still reads as a wall
of books rather than a row of pastel slabs. A book with no cover keeps its
cloth, picked from its own ISBN as before.

**A book stands as tall as it really is.** Google Books and Open Library both
report physical dimensions for many titles; where they do, the spine is drawn
to that height, so a picture book stands over a mass-market paperback the way
it does on a real shelf. Books with no measurement keep the stable-hash height.

**Class hours.** A school lends a book for a period, not for a day. The ⚙ in
the corner of the Check Out screen sets when each of the seven periods ends,
and a temporary loan can then be made "back by 3rd hour" instead of by clock
time. The loan records which hour was chosen; the server resolves it to a time
at checkout, so correcting a bell schedule later never rewrites loans that
already happened.

**Two themes re-cut.** Light is deeper than it was and now carries a second
colour — a verdigris green on the ornaments, labels and links — without raising
the contrast anywhere. Dark is accented in pewter instead of gold. The light
theme's swatch in the theme picker is now paper-white, so it reads as what it
is. No themes were added or removed.

**Fixes.** The cover of an open book is now clickable, so picking a spine on
the Check Out page lends the book you were looking at instead of falling
through to the shelf behind it, and the lending slip scrolls itself into view.
The barcode field on the Add a Book bench starts its caret at the left. The
Reading Stats tiles have room between them and the date filter. Three
stylesheet tokens that no longer existed (`--surface`, `--muted`, `--danger`)
were left pointing at nothing by the 3.1 rewrite and are repointed — the
lending slip had lost its background to one of them.

Two migrations to apply: `0005_spine_detail.sql` and `0006_class_hours.sql`.

## What's new in 3.1 — the reading room

3.1 replaces the interface outright. The old panels, banner and folder tabs are
gone; every page is now built the way the shelf view is, in one design:

- **One control line per page.** A single find field, with every filter — status,
  tag, genre, grade, Lexile, sort and grouping — folded away behind a **Refine**
  pill. Nothing is lost; it is simply not all shouting at once.
- **Cases, not grids.** Books stand on shelves inside an antique bookcase:
  panelled carcase, fluted pilasters, a stepped crown with a dentil course, a
  moulded plinth. Hover a spine and that volume pulls out and turns to show its
  cover, with a bookmark carrying the title and author.
- **Group the shelves how you like.** One case, by bookshelf, by author A–Z, or
  by reading level — each case labelled with its own title count and Lexile range.
- **Home is a front door.** A hero that states the collection in a sentence,
  three doors into the app, the "do I already have this one?" scanner, every
  library drawn as its own little bookcase, and everything coming back today.
- **Circulation reads as a ledger.** Overdue in its own boxed section, one slip
  per open loan, and the available books as a shelf you lend from.
- **Adding is a bench.** Three stations — scan, camera, by hand — with the batch
  staging table beneath.
- **Light by default**, and all six themes re-cut for the new look. The bookcase
  takes its timber and brass from whichever theme is picked.

Everything from 2.x is still here: multiple copies, temporary checkouts, Lexile
and grade levels, categories and synopses, bulk shelving, Excel export, reading
stats and Wrapped. A **Spines / Cards** switch keeps the old cover grid available
wherever books are listed.

New in the backend to support the new Home page: `/api/home-summary` now also
returns per-library counts and spines, every loan due today or overdue, and
collection totals; `/api/libraries` returns a handful of spines per library.

### 3.1.1 — fixes

- **The Libraries page could come up empty.** `GET /api/libraries` fetched each
  library's spines with its own query — one round-trip per library on top of the
  list itself. Against a local database that is instant; against a remote D1 it
  is several sequential round-trips, and if the request failed for any reason the
  page rendered nothing at all, not even its "All libraries" and "Add" cards.
  The endpoint now fetches every library's spines in a single query, and falls
  back to sending no spines rather than failing outright.
- **The Libraries page and Home now fail visibly.** If the server can't be
  reached, the gallery still renders what it can and says so, instead of leaving
  a blank page.

## 1. Requirements

- [Node.js](https://nodejs.org) version 18 or newer.

## 2. Setup

Open a terminal in this folder and run:

```bash
npm install
npm start
```

Then open **http://localhost:3000** in your browser (it'll take you to the
Add a Book page).

Your books are stored in a file called `library.db` in this folder — that's
your whole library. Back it up like any other file (copy it, put it in a
synced folder, etc.).

## 3. Using a handheld barcode scanner

Almost all USB and Bluetooth barcode scanners work as "HID keyboard
emulation" devices — to your computer, they look exactly like someone typing
very fast, followed by pressing Enter. That means:

1. Plug in the scanner (USB) or pair it (Bluetooth), no drivers needed.
2. On the **Add a Book** page, click into the text box that says "Click
   here, then scan…" so it's focused (it's focused automatically when the
   page loads).
3. Scan a book's barcode. The scanner "types" the ISBN and hits Enter for
   you — the app looks it up and adds it instantly.
4. Keep scanning! The box stays focused so you can go through a stack of
   books quickly. Head to the **Library** page any time to see what you've
   added.

If your scanner has a "USB HID keyboard" or "USB HID (Keyboard emulation)"
mode in its manual/settings, make sure that's the mode it's set to (it
usually is by default).

## 4. Using your camera

Click **"Scan with camera"**. Your browser will ask for camera permission
the first time — allow it. Point the camera at the barcode on the back of
the book (not the cover art) until it's detected. This works well on
phones; on a laptop it depends on webcam quality and lighting.

Note: camera scanning requires either `http://localhost` (works out of the
box) or `https://` if you ever host this somewhere other than your own
computer — browsers block camera access on plain `http://` for any
non-localhost address.

## 5. Reading status, ratings, notes, genre, bookshelves, and tags

On the **Library** page's **All Books** tab, click any book to open its
detail card, where you can:

- Set its **reading status** — Unread, Reading, or Read. Moving a book to
  "Reading" records today as its start date (shown right on the card); moving
  it on to "Read" closes that out and logs a reading session (start date,
  finish date, and how many days it took), which is what powers the pace and
  "read over time" charts on the Reading Stats page. If a book gets reread,
  each Reading → Read cycle adds another entry to its reading history.
- Give it a **star rating** (1–5) and jot free-form **notes/comments**.
- Check its **genre** — this fills in automatically from the book's category
  data when you scan it (Google Books / Open Library), but you can always
  edit it or set whether it's Fiction/Nonfiction yourself. Manually-added
  books (no barcode) start with no genre until you set one.
- Add or remove **tags** (free-form — type a name and hit Add; existing tags
  autocomplete).
- Check or uncheck **bookshelves** to file the book onto one or more of
  them.

The shelf bar above the grid lets you jump straight to one shelf, and the
status filter, genre dropdown, and tag dropdown all combine with it and with
the search box (which also matches genre) — so you can, say, filter to
unread Fantasy books tagged "sci-fi" on your "To Read" shelf all at once.
Click **"+ New shelf"** to create one.

## 6. The Bookshelves tab

Switch to the **Bookshelves** tab on the Library page to see your shelves
laid out like, well, shelves — each one as a horizontal row of covers.
Click a book to edit it, or **"View all"** to open that shelf's own page,
which has its own search box and tag filter scoped to just that shelf's
books. Deleting a shelf (from either the Bookshelves tab or a shelf's own
page) only un-shelves its books — it doesn't delete them from your library.

## 7. Books that don't scan

Some older or self-published books don't have their metadata in Google
Books or Open Library. If a scan comes back "No book found," click **"Add a
book manually"** below the scan box and fill in the details yourself.

## 8. Reading Stats

The **Reading Stats** page turns your reading history into charts:

- A **date range** (From / To) at the top filters every chart on the page to
  books you finished in that window — leave it blank for all-time. (Star
  ratings are shown all-time regardless of the range, since a rating isn't
  tied to a date.)
- Charts cover books & pages read by tag, reading pace (slow/moderate/fast,
  based on pages per day), book length, fiction vs. nonfiction, books by
  genre, tags on books you've read, your most-read authors, books & pages
  read per month, and your star rating distribution.
- **Your reading, wrapped** at the bottom is a year-by-year summary — pick a
  year to see that year's highlights (books finished, pages turned, top
  genre, most-read author, fastest read, longest book), and the two charts
  below it compare every year you have data for, with the selected year
  highlighted.

Charts only include books with a completed reading session — see the note
in section 5 about moving a book through **Reading → Read** to log one.

## 9. Making it available on your phone / other devices at home

By default the app only listens on your computer (`localhost`). To reach it
from your phone on the same Wi-Fi network:

1. Find your computer's local IP address (e.g. `192.168.1.42`).
2. On your phone's browser, go to `http://192.168.1.42:3000`.

(This only works while your computer is on and the server is running, and
only within your home network — it isn't exposed to the internet.)

## 10. Project structure

```
book-scanner-library/
├── server.js               Express server, SQLite database, and the API
├── package.json
├── public/
│   ├── add.html / add.js              Add a Book page (scan + manual add)
│   ├── library.html / library.js      Library page (All Books + Bookshelves tabs)
│   ├── shelf.html / shelf.js          Single bookshelf page (/shelf/:id)
│   ├── checkout.html / checkout.js    Check Out page
│   ├── stats.html / stats.js          Reading Stats page (charts + Wrapped)
│   ├── common.js                      Tiny shared helpers (escapeHtml, etc.)
│   ├── book-ui.js                     Shared book card + detail modal (library & shelf pages)
│   ├── style.css
│   ├── vendor-html5-qrcode.min.js     Barcode-decoding library (for the camera)
│   └── vendor-chart.min.js            Charting library (for Reading Stats)
└── library.db               Created automatically — your book data
```

## 11. Customizing

- **Colors/branding**: edit the CSS variables at the top of
  `public/style.css`.
- **What data is stored per book**: edit the `books` table definition and
  the `lookupBook()` function in `server.js`.
- **Reading pace thresholds**: the "slow / moderate / fast" cutoffs (pages
  per day) live as `PACE_FAST_MIN` and `PACE_MODERATE_MIN` near the top of
  the Reading Stats section in `server.js`.
- **Deploying somewhere other than your own computer**: this app has no
  authentication, so if you host it anywhere reachable by others, put it
  behind a login or a private network (e.g. a Tailscale network) first —
  otherwise anyone who finds the URL could edit your library.
