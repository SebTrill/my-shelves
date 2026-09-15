// xlsx-export.js — a tiny, dependency-free .xlsx writer.
//
// An .xlsx file is just a ZIP archive containing a handful of XML parts. All
// this app needs is one worksheet with a bold header row and plain string /
// number cells, so rather than pull in a spreadsheet library (which would add
// hundreds of KB to the Worker bundle, and several of the popular ones lean on
// Node APIs that don't exist on Workers), this builds those XML parts by hand
// and stores them in an *uncompressed* ZIP. Uncompressed means no deflate
// implementation is needed — just CRC-32 and the ZIP record layout — and Excel,
// LibreOffice, Numbers and openpyxl all read stored entries perfectly well.
//
// Shared verbatim by worker.js (Cloudflare) and server.js (local Node).

// ---------- CRC-32 (ZIP's checksum) ----------
let CRC_TABLE = null;

function crcTable() {
  if (CRC_TABLE) return CRC_TABLE;
  CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    CRC_TABLE[i] = c >>> 0;
  }
  return CRC_TABLE;
}

function crc32(bytes) {
  const table = crcTable();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const utf8 = (str) => new TextEncoder().encode(str);

// ---------- Minimal ZIP writer (STORED / no compression) ----------
function buildZip(entries) {
  const encoded = entries.map((e) => {
    const nameBytes = utf8(e.name);
    const data = typeof e.data === 'string' ? utf8(e.data) : e.data;
    return { nameBytes, data, crc: crc32(data) };
  });

  // ZIP stores DOS-format timestamps. A fixed one keeps output deterministic,
  // which makes the files diffable and the tests stable.
  const DOS_TIME = 0; // 00:00:00
  const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1; // 2020-01-01

  let localSize = 0;
  for (const e of encoded) localSize += 30 + e.nameBytes.length + e.data.length;
  let centralSize = 0;
  for (const e of encoded) centralSize += 46 + e.nameBytes.length;

  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  let off = 0;
  const offsets = [];

  // Local file headers + file data
  for (const e of encoded) {
    offsets.push(off);
    view.setUint32(off, 0x04034b50, true); // local file header signature
    view.setUint16(off + 4, 20, true); // version needed
    view.setUint16(off + 6, 0, true); // flags
    view.setUint16(off + 8, 0, true); // method: 0 = stored
    view.setUint16(off + 10, DOS_TIME, true);
    view.setUint16(off + 12, DOS_DATE, true);
    view.setUint32(off + 14, e.crc, true);
    view.setUint32(off + 18, e.data.length, true); // compressed size
    view.setUint32(off + 22, e.data.length, true); // uncompressed size
    view.setUint16(off + 26, e.nameBytes.length, true);
    view.setUint16(off + 28, 0, true); // extra field length
    off += 30;
    out.set(e.nameBytes, off);
    off += e.nameBytes.length;
    out.set(e.data, off);
    off += e.data.length;
  }

  // Central directory
  const centralStart = off;
  encoded.forEach((e, i) => {
    view.setUint32(off, 0x02014b50, true); // central directory signature
    view.setUint16(off + 4, 20, true); // version made by
    view.setUint16(off + 6, 20, true); // version needed
    view.setUint16(off + 8, 0, true); // flags
    view.setUint16(off + 10, 0, true); // method
    view.setUint16(off + 12, DOS_TIME, true);
    view.setUint16(off + 14, DOS_DATE, true);
    view.setUint32(off + 16, e.crc, true);
    view.setUint32(off + 20, e.data.length, true);
    view.setUint32(off + 24, e.data.length, true);
    view.setUint16(off + 28, e.nameBytes.length, true);
    view.setUint16(off + 30, 0, true); // extra length
    view.setUint16(off + 32, 0, true); // comment length
    view.setUint16(off + 34, 0, true); // disk number start
    view.setUint16(off + 36, 0, true); // internal attributes
    view.setUint32(off + 38, 0, true); // external attributes
    view.setUint32(off + 42, offsets[i], true); // local header offset
    off += 46;
    out.set(e.nameBytes, off);
    off += e.nameBytes.length;
  });

  // End of central directory
  view.setUint32(off, 0x06054b50, true);
  view.setUint16(off + 4, 0, true); // this disk
  view.setUint16(off + 6, 0, true); // disk with central directory
  view.setUint16(off + 8, encoded.length, true);
  view.setUint16(off + 10, encoded.length, true);
  view.setUint32(off + 12, off - centralStart, true); // central directory size
  view.setUint32(off + 16, centralStart, true); // central directory offset
  view.setUint16(off + 20, 0, true); // comment length

  return out;
}

// ---------- XML helpers ----------
function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // Control characters are illegal in XML 1.0 and will make Excel refuse the
    // file outright — book descriptions scraped from the web occasionally
    // carry them.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function columnName(index) {
  let name = '';
  let n = index;
  while (n >= 0) {
    name = String.fromCharCode(65 + (n % 26)) + name;
    n = Math.floor(n / 26) - 1;
  }
  return name;
}

function cellXml(ref, value, styleIndex) {
  const style = styleIndex ? ` s="${styleIndex}"` : '';
  if (value === null || value === undefined || value === '') {
    return `<c r="${ref}"${style}/>`;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}"${style}><v>${value}</v></c>`;
  }
  // Inline strings avoid needing a sharedStrings.xml part.
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

function rowXml(rowIndex, values, styleIndex) {
  const cells = values.map((v, i) => cellXml(columnName(i) + rowIndex, v, styleIndex)).join('');
  return `<row r="${rowIndex}">${cells}</row>`;
}

/**
 * Build a single-sheet .xlsx workbook.
 *
 * @param {object} options
 * @param {string} options.sheetName  Worksheet tab name.
 * @param {string[]} options.headers  Header row labels (rendered bold).
 * @param {Array<Array<string|number|null>>} options.rows  Data rows.
 * @returns {Uint8Array} the .xlsx file bytes
 */
function buildXlsx({ sheetName = 'Sheet1', headers = [], rows = [] }) {
  // Excel rejects these characters in a tab name, and caps it at 31 chars.
  const safeSheetName = escapeXml(String(sheetName).replace(/[\\/*?:[\]]/g, '-').slice(0, 31)) || 'Sheet1';

  const body = [rowXml(1, headers, 1), ...rows.map((r, i) => rowXml(i + 2, r, 0))].join('');

  // Give every column a sensible width so the export is readable without the
  // user having to drag each one out.
  const cols = headers
    .map((h, i) => {
      const longest = rows.reduce((max, r) => Math.max(max, String(r[i] == null ? '' : r[i]).length), String(h).length);
      const width = Math.min(Math.max(longest + 2, 10), 60);
      return `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`;
    })
    .join('');

  const sheet =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    (headers.length ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : '') +
    (cols ? `<cols>${cols}</cols>` : '') +
    `<sheetData>${body}</sheetData></worksheet>`;

  const workbook =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="${safeSheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`;

  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  // Two cell formats: 0 = plain, 1 = bold (used for the header row).
  const styles =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
    `<fills count="1"><fill><patternFill patternType="none"/></fill></fills>` +
    `<borders count="1"><border/></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="2">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
    `</cellXfs>` +
    // Without a named "Normal" style some readers warn about a missing
    // default style, so declare it explicitly.
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
    `</styleSheet>`;

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `</Types>`;

  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  return buildZip([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
    { name: 'xl/styles.xml', data: styles },
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
  ]);
}

// ---------- The columns a library export contains ----------
const EXPORT_HEADERS = [
  'Title',
  'Author(s)',
  'ISBN',
  'Library',
  'Genre',
  'Categories',
  'Fiction / Nonfiction',
  'Lexile',
  'Grade level',
  'Publisher',
  'Published',
  'Pages',
  'Reading status',
  'Started reading',
  'Rating',
  'Shelves',
  'Tags',
  'Copies',
  'Available now',
  'Checked out now',
  'Checkout status',
  'Borrower',
  'Checked out on',
  'Due',
  'Times borrowed',
  'Added on',
  'Notes',
];

const READING_LABELS = { unread: 'Unread', reading: 'Reading', read: 'Read' };

function exportRow(book, libraryNameFor) {
  return [
    book.title || '',
    book.authors || '',
    book.isbn || '',
    libraryNameFor(book.library),
    book.genre || '',
    book.categories || '',
    book.fiction_type && book.fiction_type !== 'Unknown' ? book.fiction_type : '',
    book.lexile || '',
    book.grade_level || '',
    book.publisher || '',
    book.published_date || '',
    book.page_count == null ? '' : Number(book.page_count),
    READING_LABELS[book.reading_status] || book.reading_status || '',
    book.reading_started_at || '',
    book.rating == null ? '' : Number(book.rating),
    (book.shelves || []).map((s) => s.name).join(', '),
    (book.tags || []).map((t) => t.name).join(', '),
    Number(book.copies || 1),
    Number(book.available_count == null ? 1 : book.available_count),
    Number(book.checked_out_count || 0),
    book.status === 'checked_out' ? 'Checked out' : 'Available',
    book.borrower || '',
    book.checked_out_at || '',
    book.due_at || '',
    Number(book.borrowerCount || 0),
    book.added_at || '',
    book.notes || '',
  ];
}

module.exports = { buildXlsx, buildZip, crc32, EXPORT_HEADERS, exportRow };
