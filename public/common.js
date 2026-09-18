// common.js — tiny helpers shared by every page.

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str == null ? '' : str;
  return div.innerHTML;
}

function coverStyleAttr(book) {
  return book.cover_url ? `style="background-image:url('${book.cover_url}')"` : '';
}

// ---------- Popup notifications ----------
// A floating toast, used for things the user needs to actually notice —
// chiefly "that barcode doesn't match any book we can find", which is easy to
// miss as a line of inline status text when you're looking at the book in
// your hand rather than the screen. Deliberately does not steal focus, so a
// handheld scanner keeps typing into whatever box it was aimed at.
function showToast(message, type = 'info', { title = '', duration = 6000 } = {}) {
  let host = document.getElementById('toast-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toast-host';
    host.className = 'toast-host';
    document.body.appendChild(host);
  }

  const icons = { err: '⚠️', ok: '✓', info: 'ℹ️' };
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `
    <span class="toast-icon" aria-hidden="true">${icons[type] || icons.info}</span>
    <div class="toast-text">
      ${title ? `<div class="toast-title">${escapeHtml(title)}</div>` : ''}
      <div class="toast-message">${escapeHtml(message)}</div>
    </div>
    <button class="toast-close" type="button" title="Dismiss">✕</button>
  `;

  const dismiss = () => {
    toast.classList.add('leaving');
    setTimeout(() => toast.remove(), 220);
  };
  toast.querySelector('.toast-close').addEventListener('click', dismiss);
  host.appendChild(toast);
  // Let the element land in the DOM before animating it in.
  requestAnimationFrame(() => toast.classList.add('visible'));
  if (duration) setTimeout(dismiss, duration);

  return dismiss;
}

// ---------- Theme picker (lives in the header, next to the title, as a
// single "Theme" button — clicking it opens a small popover of swatch
// options. A tiny inline script in <head> already applies the saved theme
// before first paint to avoid a flash of the wrong colors). ----------
const THEMES = [
  // The light theme reads as paper, so its swatch is paper. The ring every
  // swatch already carries is what keeps a white dot visible on a light panel.
  { id: 'original', label: 'Light', swatch: '#ffffff' },
  { id: 'dark', label: 'Dark', swatch: '#242427' },
  { id: 'pink', label: 'Pink', swatch: '#fbb1bd' },
  { id: 'light-blue', label: 'Light Blue', swatch: '#5da0cf' },
  { id: 'sage', label: 'Sage Green', swatch: '#7c9a6e' },
  { id: 'lavender', label: 'Lavender', swatch: '#a88fc9' },
];

function currentTheme() {
  try {
    const saved = localStorage.getItem('bookLibraryTheme');
    if (THEMES.some((t) => t.id === saved)) return saved;
  } catch (err) {
    /* localStorage unavailable — fall through to default */
  }
  return 'original';
}

function applyTheme(themeId) {
  document.documentElement.dataset.theme = themeId;
  try {
    localStorage.setItem('bookLibraryTheme', themeId);
  } catch (err) {
    /* ignore */
  }
  // Reading Stats charts bake their colors in at draw time — if that page
  // registered a re-theme hook, run it so open charts pick up the new palette.
  if (typeof window.__onThemeChange === 'function') window.__onThemeChange(themeId);
}

function initThemePicker() {
  const picker = document.getElementById('theme-picker');
  if (!picker) return;
  const toggleBtn = document.getElementById('theme-toggle-btn');
  const panel = document.getElementById('theme-panel');
  if (!toggleBtn || !panel) return;

  function renderSwatches() {
    const active = document.documentElement.dataset.theme || 'original';
    panel.innerHTML = THEMES.map(
      (t) => `
        <button
          class="theme-swatch-btn${t.id === active ? ' active' : ''}"
          data-theme-id="${t.id}"
          type="button"
          title="${t.label}"
          aria-label="${t.label} theme${t.id === active ? ' (current)' : ''}"
          style="background:${t.swatch}"
        ></button>
      `
    ).join('');
  }

  function openPanel() {
    panel.classList.add('open');
    toggleBtn.setAttribute('aria-expanded', 'true');
  }
  function closePanel() {
    panel.classList.remove('open');
    toggleBtn.setAttribute('aria-expanded', 'false');
  }

  applyTheme(currentTheme());
  renderSwatches();

  toggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    panel.classList.contains('open') ? closePanel() : openPanel();
  });

  panel.addEventListener('click', (e) => {
    const btn = e.target.closest('.theme-swatch-btn');
    if (!btn) return;
    applyTheme(btn.dataset.themeId);
    renderSwatches();
    closePanel();
  });

  document.addEventListener('click', (e) => {
    if (!picker.contains(e.target)) closePanel();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePanel();
  });
}

document.addEventListener('DOMContentLoaded', initThemePicker);

// ---------- Libraries (dynamic list — fetched once per page load; every
// page that shows a library picker of some kind reads from this cache). ----------
let librariesCache = [];

async function fetchLibraries() {
  const res = await fetch('/api/libraries');
  librariesCache = await res.json();
  return librariesCache;
}

async function createLibrary(name, icon) {
  const res = await fetch('/api/libraries', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, icon: icon || undefined }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not create that library.');
  await fetchLibraries();
  return data.library;
}

// ---------- Barcode scanning (hardware scanner input + camera) — shared by
// any page that needs to scan an ISBN: a "hardware scanner" text input
// (handheld scanners act like a keyboard, typing the digits then Enter) and
// an optional camera-based scanner (html5-qrcode, vendored). Calls
// onDecode(isbn) with whatever was captured; the caller decides what to do
// with it (look the book up to add it, or find it in the current library). ----------
function initBarcodeScanner({ hardwareInput, cameraToggle, cameraWrap, readerId, onDecode, onStatus, focusOnLoad = true }) {
  let html5QrCode = null;
  let cameraRunning = false;
  let lastCameraCode = null;
  let lastCameraTime = 0;

  function setStatus(message, type) {
    if (typeof onStatus === 'function') onStatus(message, type);
  }

  if (hardwareInput) {
    hardwareInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const value = hardwareInput.value;
        hardwareInput.value = '';
        onDecode(value);
      }
    });
    if (focusOnLoad) {
      window.addEventListener('load', () => hardwareInput.focus());
      document.addEventListener('click', (e) => {
        if (e.target === document.body) hardwareInput.focus();
      });
    }
  }

  async function startCamera() {
    cameraWrap.classList.add('active');
    cameraToggle.textContent = '⏹ Stop camera';
    setStatus('Starting camera…', 'pending');

    html5QrCode = new Html5Qrcode(readerId, {
      formatsToSupport: [
        Html5QrcodeSupportedFormats.EAN_13,
        Html5QrcodeSupportedFormats.EAN_8,
        Html5QrcodeSupportedFormats.UPC_A,
        Html5QrcodeSupportedFormats.UPC_E,
      ],
      verbose: false,
    });

    try {
      await html5QrCode.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 260, height: 140 } },
        onCameraDecode,
        () => {} // ignore per-frame "not found" errors
      );
      cameraRunning = true;
      setStatus('Point the camera at a barcode…', 'pending');
    } catch (err) {
      setStatus('Could not start camera — check browser permissions.', 'err');
      cameraWrap.classList.remove('active');
      cameraToggle.textContent = '📷 Scan with camera';
      console.error(err);
    }
  }

  async function stopCamera() {
    if (html5QrCode) {
      try {
        await html5QrCode.stop();
        await html5QrCode.clear();
      } catch (err) {
        console.error(err);
      }
    }
    cameraRunning = false;
    cameraWrap.classList.remove('active');
    cameraToggle.textContent = '📷 Scan with camera';
  }

  function onCameraDecode(decodedText) {
    const now = Date.now();
    // Ignore the same barcode re-firing repeatedly while it's in frame.
    if (decodedText === lastCameraCode && now - lastCameraTime < 4000) return;
    lastCameraCode = decodedText;
    lastCameraTime = now;
    onDecode(decodedText);
  }

  if (cameraToggle && cameraWrap) {
    cameraToggle.addEventListener('click', async () => {
      if (cameraRunning) {
        await stopCamera();
      } else {
        await startCamera();
      }
    });
  }

  return { stopCamera };
}
